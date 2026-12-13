# Changelog

## [2.0.0]

- **Breaking:** draw.io diagrams no longer render. Use version 1.0.5 to view them.
- **Breaking:** removed the commands that created `.flow` and draw.io files and that formatted a block or diagram. Use "Insert diagram (.flow file)" to create a `.flow` file.
- FlowMotion now requires Obsidian 1.6.6 or later.
- Removed the in-plugin diagram editors and add-on downloads. `.flow` files remain renderable in View, Source, and Split modes. Source and Split are editable with CodeMirror 6.
- Added an optional browser-editor handoff, off by default, that opens the configured address (default `http://localhost:8080`) without passing diagram content; users open and replace files themselves.
- Added source copy and file reveal actions, a quiet view switcher, and configurable playback controls.
- Preserved existing inline diagrams and file embeds while improving source diagnostics.
- Diagrams no longer play on their own by default. Turn on autoplay in settings to restore it. This also applies if you never changed the setting.
- The draw.io and Monaco add-on folders that earlier versions downloaded are deleted from the plugin folder.

## [1.0.2]

- Monaco restores Obsidian's module loader after startup. Invalid add-on archives now fail installation cleanly, even when the affected archive entry is skipped.

- CodeMirror is the default editor for `.flow` files and the diagram edit window. It includes YAML syntax highlighting, line numbers, and a live preview, with no add-on download.
- Monaco is an optional desktop add-on. FlowMotion downloads the pinned Monaco Editor package from npm when you enable **Rich Code Editor (Monaco)**.
- Press **Shift+Alt+F** to format a diagram in CodeMirror. Undo can reverse formatting separately from typing.
- Opening or clearing a document resets undo history so an undo cannot restore another file's contents.
- Fixed the transparent Monaco context menu, kept Monaco loading in the window where it started, and limited cleanup to FlowMotion's own Monaco editors.

## [1.0.0]

- Monaco 0.57 is built into `main.js`; the Code editor setting is a plain toggle and downloads nothing.
- The draw.io add-on is downloaded from its upstream project (the current `draw.war` release) when you turn it on in settings, and deleted when you turn it off. Releases and builds no longer include it.

## [0.1.0]

- First release.
- Diagrams and storyboards from YAML in `flowmotion` code blocks, rendered as animated SVG.
- Optional add-ons, off by default: a draw.io editor for `.drawio.flow` files and a Monaco code editor.
- Works without add-ons: draw.io files show a message, and CodeMirror remains available when the Rich Code Editor is off.
