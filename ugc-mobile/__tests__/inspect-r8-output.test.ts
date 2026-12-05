import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  SENTINEL_TYPES,
  V2_SENTINEL_TYPES,
  buildReport,
  checkConfiguration,
  classStatus,
  collectExpoReflectedTypes,
  diffReports,
  findKotlinTypes,
  formatReport,
  obfuscationShare,
  parseMapping,
  parseSeeds,
  parseUsage,
  readOutputs,
  summarizeResources,
} from '../scripts/inspect-r8-output.mjs';
import type { ReflectedType } from '../scripts/inspect-r8-output.mjs';

const projectRoot = path.resolve(__dirname, '..');

const MAPPING = `# compiler: R8
# compiler_version: 8.12.0
# min_api: 24
expo.modules.securestore.SecureStoreOptions -> expo.modules.securestore.SecureStoreOptions:
    java.lang.String keychainService -> keychainService
com.example.Foo -> a.b.c:
    1:1:void bar():10:10 -> a
com.example.Nested$Inner -> a.b.d:
kotlin.Metadata -> kotlin.Metadata:
`;

const SEEDS = `expo.modules.securestore.SecureStoreOptions
expo.modules.securestore.SecureStoreOptions: SecureStoreOptions(java.lang.String,boolean)
kotlin.Metadata
`;

const USAGE = `com.example.Gone
com.example.Partial:
    void unused()
    int alsoUnused
expo.modules.image.records.ContentPosition
`;

const CONFIGURATION = `-keepattributes AnnotationDefault,EnclosingMethod,InnerClasses,RuntimeVisibleAnnotations,Signature
-dontoptimize
-keep class * implements expo.modules.kotlin.records.Record {
  *;
}
-keep enum * implements expo.modules.kotlin.types.Enumerable {
  *;
}
-keep class kotlin.Metadata { *; }
-keep class expo.modules.** { *; }
`;

// The Expo Modules v2 rules, as expo-modules-core 58 ships them in its consumer rules.
const V2_CONFIGURATION = `-keep class expo.modules.ExpoModulesV2ModuleList { public <init>(); }
-keep class * extends io.github.expo.modules.v2.Module {
  <init>();
  static ** INSTANCE;
}
-keep class io.github.expo.kolibri.** { *; }
-keep class io.github.expo.modules.v2.** { *; }
`;

// A program that carries the v2 runtime: its classes, the generated module list (looked up by
// name), one v2 module and a Pika class.
const V2_MAPPING = `${MAPPING}io.github.expo.modules.v2.react.ReactRuntime -> io.github.expo.modules.v2.react.ReactRuntime:
io.github.expo.pika.PIntrospectionData -> a.b.g:
expo.modules.ExpoModulesV2ModuleList -> a.b.f:
expo.modules.crypto.CryptoModule -> expo.modules.crypto.CryptoModule:
`;

function writeOutputs(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'r8-outputs-'));
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) writeFileSync(path.join(dir, name), content);
  return dir;
}

/**
 * The plan for widening the R8 shape (docs/plans/android-app-optimization-plan-2026-09-05.md)
 * reads AGP's R8 outputs before any device launch. These pin the parsers to the
 * file formats and the report to the two records that failed in build 62.
 */
describe('inspect-r8-output', () => {
  it('reads class lines from mapping.txt and scores the renamed share', () => {
    const classes = parseMapping(MAPPING);
    expect(classes).toEqual([
      { original: 'expo.modules.securestore.SecureStoreOptions', renamed: 'expo.modules.securestore.SecureStoreOptions' },
      { original: 'com.example.Foo', renamed: 'a.b.c' },
      { original: 'com.example.Nested$Inner', renamed: 'a.b.d' },
      { original: 'kotlin.Metadata', renamed: 'kotlin.Metadata' },
    ]);
    expect(obfuscationShare(classes)).toEqual({ total: 4, renamed: 2, share: 0.5 });
    expect(obfuscationShare([])).toEqual({ total: 0, renamed: 0, share: 0 });
  });

  it('separates kept classes from kept members in seeds.txt', () => {
    const seeds = parseSeeds(SEEDS);
    expect([...seeds.classes]).toEqual(['expo.modules.securestore.SecureStoreOptions', 'kotlin.Metadata']);
    expect(seeds.members.get('expo.modules.securestore.SecureStoreOptions')).toEqual([
      'SecureStoreOptions(java.lang.String,boolean)',
    ]);
  });

  it('separates removed classes from partially shrunk ones in usage.txt', () => {
    const usage = parseUsage(USAGE);
    expect([...usage.removedClasses]).toEqual(['com.example.Gone', 'expo.modules.image.records.ContentPosition']);
    expect(usage.removedMembers.get('com.example.Partial')).toEqual(['void unused()', 'int alsoUnused']);
  });

  it('reads the rules the app relies on from the merged configuration', () => {
    expect(checkConfiguration(CONFIGURATION)).toEqual({
      recordsKept: true,
      enumerablesKept: true,
      kotlinMetadataKept: true,
      blanketExpoKeep: true,
      v2ModuleListKept: false,
      v2ModulesKept: false,
      v2RuntimeKept: false,
      v2KolibriKept: false,
      dontoptimize: true,
      dontobfuscate: false,
      dontshrink: false,
      allowaccessmodification: false,
      repackageclasses: false,
      keepattributes: ['AnnotationDefault', 'EnclosingMethod', 'InnerClasses', 'RuntimeVisibleAnnotations', 'Signature'],
    });
    expect(checkConfiguration('-allowaccessmodification\n-repackageclasses\n').dontoptimize).toBe(false);
  });

  it('reads the Expo Modules v2 rules from the merged configuration (SDK 58, expo-modules-core consumer rules)', () => {
    expect(checkConfiguration(V2_CONFIGURATION)).toMatchObject({
      v2ModuleListKept: true,
      v2ModulesKept: true,
      v2RuntimeKept: true,
      v2KolibriKept: true,
    });
  });

  it('finds Kotlin classes with their supertypes, nested ones as Outer$Inner', () => {
    const source = `package expo.modules.example

import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import expo.modules.kotlin.types.Enumerable

// a class mentioned in a comment is not a declaration
class Options(
  @Field val keychainService: String = "class",
  @Field val callback: (Int) -> Unit = {}
) : Record

data class Position(@Field val top: Double? = null) : Record, java.io.Serializable {
  class Inner(@Field val x: Int = 0) : Record
  enum class Mode(val value: String) : Enumerable { A("a"), B("b") }
  fun describe() = Mode::class.java.simpleName
}

enum class Mood : Enumerable { HAPPY }

class Trait<InputType> @PublishedApi internal constructor(
  val exportImpl: (Int) -> Unit
) : Base<InputType> {
  companion object {
    data class Defaults(@Field val compression: Int = 100) : Record
  }
  object Named : Base() {
    class Deep : Record
  }
}

class Plain
`;
    expect(findKotlinTypes(source)).toEqual([
      { name: 'Options', kind: 'class', supertypes: 'Record' },
      { name: 'Position', kind: 'class', supertypes: 'Record, java.io.Serializable' },
      { name: 'Position$Inner', kind: 'class', supertypes: 'Record' },
      { name: 'Position$Mode', kind: 'enum', supertypes: 'Enumerable' },
      { name: 'Mood', kind: 'enum', supertypes: 'Enumerable' },
      { name: 'Trait', kind: 'class', supertypes: 'Base<InputType>' },
      { name: 'Trait$Companion', kind: 'object', supertypes: '' },
      { name: 'Trait$Companion$Defaults', kind: 'class', supertypes: 'Record' },
      { name: 'Trait$Named', kind: 'object', supertypes: 'Base()' },
      { name: 'Trait$Named$Deep', kind: 'class', supertypes: 'Record' },
      { name: 'Plain', kind: 'class', supertypes: '' },
    ]);
  });

  it('collects the records and enumerables the installed Expo modules convert by reflection', () => {
    const types = collectExpoReflectedTypes(projectRoot);
    const names = types.map((type) => type.name);

    // The two records that failed in build 62 must always be on the list, and
    // the scanner must see nested declarations the way mapping.txt spells them.
    expect(names).toContain('expo.modules.securestore.SecureStoreOptions');
    expect(names).toContain('expo.modules.image.records.ContentPosition');
    expect(types.find((type) => type.name === 'expo.modules.securestore.SecureStoreOptions')?.kind).toBe('record');
    expect(names.some((name) => name.includes('$'))).toBe(true);
    // A record declared inside a companion object is spelled through it.
    expect(names).toContain('expo.modules.kotlin.traits.SavableTrait$Companion$SavableBitmapOptions');
    expect(types.filter((type) => type.kind === 'enumerable').length).toBeGreaterThan(0);
    expect(types.length).toBeGreaterThan(50);
  });

  it('reports kept, renamed, removed and missing classes and fails on a lost sentinel', () => {
    const dir = writeOutputs({
      'mapping.txt': MAPPING,
      'seeds.txt': SEEDS,
      'usage.txt': USAGE,
      'configuration.txt': CONFIGURATION,
    });
    const outputs = readOutputs(dir);

    expect(classStatus('expo.modules.securestore.SecureStoreOptions', outputs)).toEqual({ status: 'kept-by-name' });
    expect(classStatus('com.example.Foo', outputs)).toEqual({ status: 'renamed', renamed: 'a.b.c' });
    expect(classStatus('com.example.Gone', outputs)).toEqual({ status: 'removed' });
    expect(classStatus('com.example.Unknown', outputs)).toEqual({ status: 'missing' });

    const report = buildReport(outputs, [
      { name: 'com.example.Nested.Inner', kind: 'record', package: 'example', file: 'x.kt' },
      { name: 'com.example.Gone', kind: 'enumerable', package: 'example', file: 'y.kt' },
    ]);
    expect(report.share.share).toBe(0.5);
    expect(report.survivors.map((survivor) => [survivor.name, survivor.status])).toEqual([
      ['expo.modules.securestore.SecureStoreOptions', 'kept-by-name'],
      ['expo.modules.image.records.ContentPosition', 'removed'],
      ['kotlin.Metadata', 'kept-by-name'],
      // A scanner miss on nesting resolves to the `$` spelling in the same package.
      ['com.example.Nested.Inner', 'renamed'],
      ['com.example.Gone', 'removed'],
    ]);
    expect(report.failures).toEqual([
      'expo.modules.image.records.ContentPosition: removed',
      'com.example.Gone: removed',
    ]);
    expect(report.expoClasses).toEqual({
      'expo.modules.securestore.SecureStoreOptions': 'kept-by-name',
      'expo.modules.image.records.ContentPosition': 'removed',
    });
    expect(SENTINEL_TYPES).toHaveLength(3);
  });

  /**
   * Expo Modules v2 (SDK 58: expo-crypto, expo-haptics, expo-application). ExpoModulesV2Host finds
   * the generated list with Class.forName("expo.modules.ExpoModulesV2ModuleList") and, when the name
   * is not there, installs no v2 module and logs nothing; the modules are then made by reflection.
   * The first review of PR 1039 found the inspector named none of it.
   */
  it('requires the v2 module list by name in a program that carries the v2 runtime, and counts io.github.expo.*', () => {
    const v2Modules: ReflectedType[] = [
      { name: 'expo.modules.crypto.CryptoModule', kind: 'v2-module', package: 'expo-crypto', file: 'c.kt' },
      { name: 'expo.modules.haptics.HapticsModule', kind: 'v2-module', package: 'expo-haptics', file: 'h.kt' },
    ];
    const renamed = buildReport(
      readOutputs(writeOutputs({ 'mapping.txt': V2_MAPPING, 'usage.txt': `${USAGE}io.github.expo.pika.Gone\nexpo.modules.haptics.HapticsModule\n` })),
      v2Modules
    );
    expect(V2_SENTINEL_TYPES).toEqual(['expo.modules.ExpoModulesV2ModuleList']);
    expect(renamed.failures).toEqual([
      'expo.modules.image.records.ContentPosition: removed',
      'expo.modules.ExpoModulesV2ModuleList: renamed',
      'expo.modules.haptics.HapticsModule: removed',
    ]);
    expect(renamed.survivors.find((survivor) => survivor.name === 'expo.modules.crypto.CryptoModule')).toMatchObject({
      kind: 'v2-module',
      status: 'kept-by-name',
    });
    expect(renamed.expoClasses).toMatchObject({
      'io.github.expo.modules.v2.react.ReactRuntime': 'kept-by-name',
      'io.github.expo.pika.PIntrospectionData': 'renamed',
      'io.github.expo.pika.Gone': 'removed',
    });
    expect(formatReport(renamed)).toContain('io.github.expo.* classes (Expo Modules v2 runtime, Pika): 3 (kept-by-name 1, renamed 1, removed 1)');

    const kept = buildReport(
      readOutputs(
        writeOutputs({
          'mapping.txt': V2_MAPPING.replace(
            'expo.modules.ExpoModulesV2ModuleList -> a.b.f:',
            'expo.modules.ExpoModulesV2ModuleList -> expo.modules.ExpoModulesV2ModuleList:'
          ),
        })
      ),
      []
    );
    expect(kept.survivors.find((survivor) => survivor.name === 'expo.modules.ExpoModulesV2ModuleList')).toMatchObject({
      kind: 'sentinel',
      status: 'kept-by-name',
    });
    expect(kept.failures.filter((failure) => failure.startsWith('expo.modules.ExpoModulesV2ModuleList'))).toEqual([]);

    // A program without the v2 runtime (SDK 55 and before) makes no such lookup.
    const withoutV2 = buildReport(readOutputs(writeOutputs({ 'mapping.txt': MAPPING })), []);
    expect(withoutV2.survivors.map((survivor) => survivor.name)).not.toContain('expo.modules.ExpoModulesV2ModuleList');
    // A runtime R8 removed whole still counts as carried.
    const removedV2 = buildReport(
      readOutputs(writeOutputs({ 'mapping.txt': MAPPING, 'usage.txt': 'io.github.expo.modules.v2.react.ReactRuntime\n' })),
      []
    );
    expect(removedV2.failures).toContain('expo.modules.ExpoModulesV2ModuleList: missing');
  });

  it('collects the installed v2 modules, classes and objects alike, and never a v1 module', () => {
    const names = (types: { name: string; kind: string }[]) =>
      types.filter((type) => type.kind === 'v2-module').map((type) => type.name);
    expect(names(collectExpoReflectedTypes(projectRoot))).toEqual([
      'expo.modules.application.ApplicationModule',
      'expo.modules.crypto.CryptoModule',
      'expo.modules.haptics.HapticsModule',
    ]);

    const root = mkdtempSync(path.join(tmpdir(), 'r8-v2-modules-'));
    const sources = path.join(root, 'node_modules', 'expo-example', 'android', 'src', 'main', 'java', 'expo', 'modules', 'example');
    mkdirSync(sources, { recursive: true });
    writeFileSync(
      path.join(sources, 'V1Module.kt'),
      `package expo.modules.example

import expo.modules.kotlin.modules.Module

class V1Module : Module() {
  override fun definition() = ModuleDefinition { Name("V1") }
}
`
    );
    writeFileSync(
      path.join(sources, 'V2Modules.kt'),
      `package expo.modules.example

import io.github.expo.modules.v2.ExpoModule
import io.github.expo.modules.v2.JS
import io.github.expo.modules.v2.Module

@ExpoModule("ExampleV2")
class V2Module : Module() {
  @JS fun ping(): String = "pong"
}

@ExpoModule("ExampleV2Object")
object V2ObjectModule : Module()
`
    );
    expect(names(collectExpoReflectedTypes(root))).toEqual([
      'expo.modules.example.V2Module',
      'expo.modules.example.V2ObjectModule',
    ]);
  });

  it('reads reachability markings and any removal lines from resources.txt', () => {
    const summary = summarizeResources(`Marking string:catalyst_reload_error:2131951696 reachable: referenced from classes.dex
Marking drawable:ic_stat_notify:2131230900 reachable: referenced from AndroidManifest.xml
    @com.magicbooklet.mobile:attr/colorOnSurface
Marking drawable:unused_banner:2131230901 reachable: referenced from classes.dex
Skipped unused resource res/drawable/old_logo.png: 1234 bytes (replaced with small dummy file of size 67 bytes)
`);
    expect(summary.reachableCount).toBe(3);
    expect(summary.reachableByType).toEqual({ drawable: 2, string: 1 });
    expect(summary.removed).toEqual(['res/drawable/old_logo.png']);
    expect(summary.removedCount).toBe(1);
  });

  it('diffs two builds by expo.modules.* status and configuration flags', () => {
    const before = buildReport(
      readOutputs(writeOutputs({ 'mapping.txt': MAPPING, 'usage.txt': USAGE, 'configuration.txt': CONFIGURATION })),
      []
    );
    const after = buildReport(
      readOutputs(
        writeOutputs({
          'mapping.txt': MAPPING.replace(
            'expo.modules.securestore.SecureStoreOptions -> expo.modules.securestore.SecureStoreOptions:',
            'expo.modules.securestore.SecureStoreOptions -> a.b.e:'
          ),
          'usage.txt': 'com.example.Gone\n',
          'configuration.txt': CONFIGURATION.replace('-dontoptimize\n', '-allowaccessmodification\n'),
        })
      ),
      []
    );
    const diff = diffReports(before, after);
    expect(diff.changed).toEqual([
      { name: 'expo.modules.image.records.ContentPosition', from: 'removed', to: 'absent' },
      { name: 'expo.modules.securestore.SecureStoreOptions', from: 'kept-by-name', to: 'renamed' },
    ]);
    expect(diff.configurationChanges.map((change) => change.key).sort()).toEqual(['allowaccessmodification', 'dontoptimize']);
    expect(diff.survivorChanges).toEqual([
      { name: 'expo.modules.securestore.SecureStoreOptions', from: 'kept-by-name', to: 'renamed' },
      { name: 'expo.modules.image.records.ContentPosition', from: 'removed', to: 'missing' },
    ]);
  });
});
