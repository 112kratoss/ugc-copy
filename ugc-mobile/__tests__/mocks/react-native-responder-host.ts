import { existsSync, readFileSync, statSync } from 'node:fs';
import { createRequire, Module } from 'node:module';
import path from 'node:path';

import { transformSync } from '@babel/core';
import type React from 'react';

/**
 * React Native's own renderer, the file that ships in the app, mounted over a
 * stand-in for the native side: enough to draw host views and send them
 * touches, so a test can ask the real responder system who is given a touch.
 *
 * The suites beside this one double `react-native` itself, because its entry
 * is Flow, which vitest cannot parse. A double hands a test the handlers a
 * component passed; it cannot say what React Native then does with their
 * answers: who is asked next, who ends up holding the touch, who is asked
 * about the touch after it. That is decided in plain JavaScript, so it runs
 * here as it is.
 *
 * Since React Native 0.88 the renderer hands every native event to React
 * Native's own dispatch (`src/private/renderer/events`: a responder system of
 * its own, then DOM-style capture and bubble over the element tree) whenever
 * the `enableNativeEventTargetEventDispatching` flag is on, which is its
 * default; with the flag off the renderer's built-in responder system runs, as
 * it did through 0.83. The host runs whichever React Native's default picks,
 * read from its own flag file. That dispatch is Flow source, so it is loaded
 * with its types stripped, over stand-ins where it reaches the native side:
 * the elements (`ReadOnlyElement`, whose parent and props here come from the
 * renderer's fibers), the UI manager, and the view config registry.
 *
 * Nothing is aliased for other suites: everything is loaded by path, into the
 * test file that asks for it.
 */
const nodeRequire = createRequire(import.meta.url);
const reactNativeRoot = path.dirname(nodeRequire.resolve('react-native/package.json'));

const RENDERERS = {
  /** What a store build and an update run. */
  production: 'react-native/Libraries/Renderer/implementations/ReactFabric-prod.js',
  /** What a development build runs. */
  development: 'react-native/Libraries/Renderer/implementations/ReactFabric-dev.js',
};
export type RendererBuild = keyof typeof RENDERERS;

/** Whether React Native, as installed, dispatches native events through its own EventTarget dispatch. */
export const EVENT_TARGET_DISPATCH = (() => {
  const flags = readFileSync(path.join(reactNativeRoot, 'src/private/featureflags/ReactNativeFeatureFlags.js'), 'utf8');
  const declared = /createJavaScriptFlagGetter\(\s*'enableNativeEventTargetEventDispatching',\s*(true|false)\s*,?\s*\)/.exec(flags);
  if (!declared) throw new Error('React Native no longer declares enableNativeEventTargetEventDispatching: revisit this host.');
  return declared[1] === 'true';
})();

const ROOT_TAG = 11;

/** A host view. Its `testID` is how a test names it when sending a touch. */
export const HostView = 'RCTView' as unknown as React.ComponentType<{ testID?: string; children?: React.ReactNode } & Record<string, unknown>>;

type TouchPhase = 'start' | 'move' | 'end' | 'cancel';
type ShadowNode = { tag: number; testID?: string };
type FabricRenderer = {
  render: (element: React.ReactElement, containerTag: number, callback: null, concurrentRoot: boolean) => unknown;
  unmountComponentAtNode: (containerTag: number) => void;
  getPublicInstanceFromInternalInstanceHandle: (fiber: Fiber) => unknown;
};
/** The part of a React fiber this host reads: a host component's state node is the renderer's `{ node, canonical }`. */
type Fiber = { return: Fiber | null; stateNode: { node?: ShadowNode; canonical?: { currentProps: Record<string, unknown> } } | null };

/** Answers one of the renderer's own `require` calls with a stand-in. */
function provide(specifier: string, exports: unknown) {
  const filename = nodeRequire.resolve(specifier);
  const standIn = new Module(filename);
  standIn.filename = filename;
  standIn.exports = exports;
  standIn.loaded = true;
  nodeRequire.cache[filename] = standIn;
}

const FLOW_PLUGINS = [
  nodeRequire.resolve('babel-plugin-syntax-hermes-parser'),
  nodeRequire.resolve('@babel/plugin-transform-flow-strip-types'),
  nodeRequire.resolve('@babel/plugin-transform-modules-commonjs'),
];

/**
 * Loads React Native's own Flow sources as plain JavaScript, each module once,
 * its relative requires resolved beside it. A stand-in, named by its path from
 * the package root without `.js`, answers in place of the file.
 */
function createFlowLoader(standIns: Record<string, unknown>) {
  const loaded = new Map<string, { exports: unknown }>();
  const resolveBeside = (from: string, specifier: string) => {
    const base = path.resolve(path.dirname(from), specifier);
    const found = [base, `${base}.js`, path.join(base, 'index.js')].find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
    if (!found) throw new Error(`${path.relative(reactNativeRoot, from)} asked for ${specifier}, which is not there.`);
    return found;
  };
  const load = (file: string): unknown => {
    const name = path.relative(reactNativeRoot, file).replace(/\.js$/, '');
    if (name in standIns) return standIns[name];
    const cached = loaded.get(file);
    if (cached) return cached.exports;
    const module = { exports: {} as unknown };
    loaded.set(file, module);
    const code = transformSync(readFileSync(file, 'utf8'), { babelrc: false, configFile: false, filename: file, plugins: FLOW_PLUGINS })?.code;
    if (code == null) throw new Error(`Babel returned nothing for ${name}.`);
    const localRequire = (specifier: string) => (specifier.startsWith('.') ? load(resolveBeside(file, specifier)) : nodeRequire(specifier));
    new Function('exports', 'require', 'module', '__filename', '__dirname', code)(module.exports, localRequire, module, file, path.dirname(file));
    return module.exports;
  };
  return (name: string) => load(path.join(reactNativeRoot, `${name}.js`)) as Record<string, any>;
}

const touchEvents = Object.fromEntries(['Start', 'Move', 'End', 'Cancel'].map(phase => [
  `topTouch${phase}`,
  { phasedRegistrationNames: { bubbled: `onTouch${phase}`, captured: `onTouch${phase}Capture` } },
]));

export function createResponderHost(build: RendererBuild = 'production') {
  const views = new Map<string, { fiber: unknown; tag: number }>();
  let dispatch: ((target: unknown, type: string, nativeEvent: object) => void) | undefined;
  let jsResponder: string | null = null;
  let clock = 1000;
  let renderer: FabricRenderer | undefined;

  const copy = (node: ShadowNode) => ({ ...node });
  const host = globalThis as unknown as { __DEV__?: boolean };
  host.__DEV__ = build === 'development';
  const fabricUIManager = {
    registerEventHandler: (handler: typeof dispatch) => { dispatch = handler; },
    createNode: (tag: number, _viewName: string, _rootTag: number, props: { testID?: string } | null, fiber: unknown): ShadowNode => {
      if (props?.testID) views.set(props.testID, { fiber, tag });
      return { tag, testID: props?.testID };
    },
    cloneNode: copy,
    cloneNodeWithNewChildren: copy,
    cloneNodeWithNewProps: copy,
    cloneNodeWithNewChildrenAndProps: copy,
    createChildSet: () => [],
    appendChild: () => {},
    appendChildToSet: () => {},
    completeRoot: () => {},
    // What Android acts on: the view it is told holds the touch intercepts the native one.
    setIsJSResponder: (node: ShadowNode, isResponder: boolean) => {
      if (isResponder) jsResponder = node.testID ?? `#${node.tag}`;
      else if (jsResponder === (node.testID ?? `#${node.tag}`)) jsResponder = null;
    },
  };

  // React Native's EventTarget dispatch, over elements that are the renderer's host fibers.
  const standIns: Record<string, unknown> = {
    'src/private/featureflags/ReactNativeFeatureFlags': {
      __esModule: true,
      enableNativeEventTargetEventDispatching: () => EVENT_TARGET_DISPATCH,
    },
    'Libraries/ReactNative/FabricUIManager': { __esModule: true, getFabricUIManager: () => fabricUIManager },
    'Libraries/Renderer/shims/ReactNativeViewConfigRegistry': {
      __esModule: true,
      customBubblingEventTypes: touchEvents,
      customDirectEventTypes: {},
    },
  };
  const loadFlow = createFlowLoader(standIns);
  const { default: EventTarget } = loadFlow('src/private/webapis/dom/events/EventTarget');
  const { EVENT_TARGET_GET_THE_PARENT_KEY, EVENT_TARGET_GET_DECLARATIVE_LISTENER_KEY } = loadFlow('src/private/webapis/dom/events/internals/EventTargetInternals');
  const { getBubbledPropName, getCapturedPropName } = loadFlow('src/private/webapis/dom/events/internals/EventInternals');

  const hostAbove = (fiber: Fiber) => {
    let above = fiber.return;
    while (above != null && above.stateNode?.canonical == null) above = above.return;
    return above;
  };
  /** A host view's public instance, as React Native's element: its parent and props read from the renderer's fibers. */
  class HostElement extends EventTarget {
    readonly fiber: Fiber;
    constructor(fiber: Fiber) {
      super();
      this.fiber = fiber;
    }
    /** The host view's element above this one. */
    hostParent(): HostElement | null {
      const above = hostAbove(this.fiber);
      return above == null ? null : (renderer?.getPublicInstanceFromInternalInstanceHandle(above) as HostElement | null) ?? null;
    }
    [EVENT_TARGET_GET_THE_PARENT_KEY]() {
      return this.hostParent();
    }
    [EVENT_TARGET_GET_DECLARATIVE_LISTENER_KEY](event: unknown, isCapture: boolean) {
      const propName = isCapture ? getCapturedPropName(event) : getBubbledPropName(event);
      const listener = propName == null ? null : this.fiber.stateNode?.canonical?.currentProps[propName];
      return typeof listener === 'function' ? listener : null;
    }
    contains(other: HostElement | null) {
      for (let node: HostElement | null = other; node != null; node = node.hostParent()) {
        if (node === this) return true;
      }
      return false;
    }
  }
  standIns['src/private/webapis/dom/nodes/ReadOnlyElement'] = { __esModule: true, default: HostElement };
  standIns['src/private/webapis/dom/nodes/internals/NodeInternals'] = {
    __esModule: true,
    getCurrentProps: (element: HostElement) => element.fiber.stateNode?.canonical?.currentProps ?? {},
    getNativeElementReference: (element: HostElement) => element.fiber.stateNode?.node ?? null,
  };
  const { default: dispatchNativeEvent } = loadFlow('src/private/renderer/events/dispatchNativeEvent');

  provide('react-native/setup-env', {});
  provide('react-native/react-private-interface', {
    fabricUIManager,
    ReactNativeFeatureFlags: standIns['src/private/featureflags/ReactNativeFeatureFlags'],
    dispatchNativeEvent,
    ReactNativeViewConfigRegistry: {
      customBubblingEventTypes: touchEvents,
      customDirectEventTypes: {},
      get: () => ({ uiViewClassName: 'RCTView', validAttributes: { testID: true }, bubblingEventTypes: touchEvents, directEventTypes: {} }),
    },
    createPublicInstance: (_tag: number, _viewConfig: unknown, fiber: Fiber) => new HostElement(fiber),
    createPublicRootInstance: (tag: number) => ({ tag }),
    createPublicTextInstance: () => ({}),
    createAttributePayload: (props: { testID?: string }) => ({ testID: props.testID }),
    diffAttributePayloads: () => null,
    getNativeTagFromPublicInstance: (instance: { tag: number }) => instance.tag,
    getNodeFromPublicInstance: () => null,
    getInternalInstanceHandleFromPublicInstance: (instance: HostElement) => instance.fiber,
    deepFreezeAndThrowOnMutationInDev: () => {},
    RawEventEmitter: { emit: () => {} },
    ReactFiberErrorDialog: { showErrorDialog: () => true },
  });

  // A renderer of its own for every host: who holds a touch is kept in the renderer's module.
  const rendererPath = nodeRequire.resolve(RENDERERS[build]);
  delete nodeRequire.cache[rendererPath];
  renderer = nodeRequire(rendererPath) as FabricRenderer;
  const mounted = renderer;

  return {
    /** Draws the tree. */
    mount(tree: React.ReactElement) {
      mounted.render(tree, ROOT_TAG, null, false);
      if (views.size === 0) throw new Error('The renderer drew nothing: no view with a testID was mounted.');
    },
    /**
     * One native touch event of one finger, on the view with this `testID`:
     * the view the native side found under the finger when it came down. An
     * `end` or a `cancel` leaves no finger on the screen.
     */
    touch(phase: TouchPhase, testID: string, at: { x?: number; y?: number } = {}) {
      const view = views.get(testID);
      if (!view || !dispatch) throw new Error(`No view "${testID}" is mounted.`);
      const finger = { identifier: 0, target: view.tag, pageX: at.x ?? 0, pageY: at.y ?? 0, locationX: at.x ?? 0, locationY: at.y ?? 0, timestamp: (clock += 16) };
      const lifted = phase === 'end' || phase === 'cancel';
      dispatch(view.fiber, `topTouch${phase[0].toUpperCase()}${phase.slice(1)}`, { ...finger, changedTouches: [finger], touches: lifted ? [] : [finger] });
    },
    /** The `testID` of the view the native side was last told holds the touch for JS, or null. */
    responder: () => jsResponder,
    unmount() {
      mounted.unmountComponentAtNode(ROOT_TAG);
    },
  };
}

export type ResponderHost = ReturnType<typeof createResponderHost>;
