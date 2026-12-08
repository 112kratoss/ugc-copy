---
name: post
description: Post what the person just made on Magic Booklet, on their profile and in Explore. It takes a picture or video made in this conversation, with Magic Booklet or with any other tool, or a file they point to. Use when the person asks to post, share or publish media they made, such as "post this" or "put it on Magic Booklet".
allowed-tools:
  - mcp__plugin_magicbooklet_magicbooklet__list_creations
  - mcp__plugin_magicbooklet_magicbooklet__get_generation
  - mcp__plugin_magicbooklet_magicbooklet__get_post
---

# Post what was just made

A post goes out under the person's name, on their profile and in Explore. This skill starts when they ask for it, after the media exists: it finds what they mean, says which it is, and posts it once they have agreed to the title and to who can see it. Never post because media was made; post because they asked.

If the Magic Booklet tools are missing, the server is not connected or not signed in. In Claude Code, tell the person to run `/mcp`, pick the magicbooklet server and choose Authenticate. In Codex, tell them to run `codex mcp login magicbooklet` in a terminal. Any other client is set up at magicbooklet.com/developers/mcp.

## 1. Find what they mean

Look at what was made in this conversation, newest first.

- **A Magic Booklet creation**: a run you started with `create_media`, or one they name by its link or id. It has a generation id. If they say "my last creation" and you have no id, call `list_creations` and show the newest finished ones for them to pick.
- **Media made with anything else**: a picture or video another tool or your own image tool made, a file you wrote or saved, or a file they point to. It is a file on this machine, a public https link, or a file of the conversation that your client can hand to a tool.

Say which one you mean, its name and where it is or the creation's link, and wait for their yes before anything is sent. Do this even when they gave the title and who can see it in the same message: confirm which files, and that they are the person's to post. If two or more could be meant, or none is certain, ask. A screenshot, a download or a file from the project is not theirs to post just because it is the newest picture: post only what they made or chose.

A post takes 1 to 5 pictures or videos, in the order they will show, and no audio.

## 2. The words

- A title specific to what the media shows, such as "Paper lantern over a lake at dusk". Never a placeholder: a public post is refused when its title is made only of stand-in words such as test, demo, draft, sample, example, untitled or placeholder (with or without words like "my", "new" or a number), and any title with lorem, ipsum or asdf. Show the person the title and use their edit.
- Who can see it: public (their profile and Explore) or private (only them). Ask; do not assume public.
- For media made elsewhere, what made it: the tool, and its model or version where it has one. If you made it yourself in this conversation, name the tool you used and let them correct it; otherwise ask. Never guess, and never name Magic Booklet, which did not make it.
- A description, if they want one. Mark it as sensitive only when it is.

## 3. Post it

**A Magic Booklet creation.** Call `publish_post` with its `generation_id`, the title and their choices. By default the post carries the creation's recipe, its prompt and inputs, free, so others can remix it: ask whether they would rather not allow remixes. A creation that already has a post (`list_creations` marks it `posted`) is not posted twice: the same call answers that post, and a visibility given with it changes who can see that post. So say it is already posted, give them its link, and ask before posting it again; then leave visibility out unless they asked to change it.

**Media made elsewhere.** Stage each file, one at a time, then publish them together.

- A file on this machine: say which file you are about to send, then call `request_upload` with its name, its type and its exact size in bytes (`wc -c < FILE` gives it). The answer holds one curl command: run it with the file's path, in single quotes, in place of FILE and wait for it to finish. It prints a line with "Key" once the file is stored; anything else is a refusal. Then call `upload_input` with the upload id that answer gave.
- A link (a public https address): call `upload_input` with `url`.
- A file of the conversation, where your client hands files to tools itself: call `upload_input` with the file as `file`, and the client fills in where to fetch it. Do not make up a `download_url`. Where your shell has no network, use this and not `request_upload`: an upload that is never sent holds one of the open places.

A picture may be 25 MB and a video 50 MB at most. Only four uploads can be open at once for an account, and one that is refused keeps its place for up to a day, so give the exact size and the file's own type the first time. If no way reaches the file from where you run (no shell, no link, nothing to attach), say so plainly and tell them how to get it there: a public link, or the upload on magicbooklet.com.

Each `upload_input` answer names the staged file's `storage_path`. Call `publish_post` with `uploads` (each `storage_path`, in order), the title, `made_with` and their choices.

## 4. After

Give them the post's link. Keep the post id: the creations list does not show a post made from uploads, so the id is how you read it again with `get_post`. If the answer says it was already published, that is the same post, and nothing was posted twice.

If the server refuses it (a placeholder title, the daily limit on posts from agents, a name it does not take as what made the media), say why and what to change. `delete_post` takes a post down for good; use it only when they ask.
