# Queue Reordering

VELVET BLUE now supports changing the actual playback order from the Now Playing queue panel.

## Controls

- Drag the grip (`⠿`) beside a track to reorder it. Pointer events support mouse and touch input.
- Use `↑` / `↓` to move a track one position.
- Use `⇡` to move a track to the first position after the currently playing track.
- Use `⇣` to move a track to the end of the queue.
- Keyboard users can focus the grip and use Arrow Up, Arrow Down, Home, and End for the same actions.

The currently playing track remains the same when another item is moved. Reordering updates the queue model's playback order, not only the rendered rows. The updated queue is saved through the existing player-state persistence and restored with the existing snapshot mechanism.

## Implementation

- `static/js/pure.js`: queue-model reorder operations.
- `static/js/player.js`: engine methods that emit queue updates and persist successful changes.
- `static/js/ui.js`: drag, pointer, keyboard, and position-control interactions.
- `static/css/main.css`: drag states, drop indicators, and responsive controls.
- `tests/js/pure.test.js`: queue reorder, shuffle, current-track, and restore tests.

## Verification

`npm run test:unit` passes all 23 tests. All files in `static/js/` pass `node --check`.

The optional DOM smoke test (`npm run test:smoke`) could not run in the current environment because the development dependency `jsdom` is not installed. A real-browser visual and touch-device test is still recommended before release.
