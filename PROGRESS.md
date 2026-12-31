# Progress

## Milestones

- [x] **1. Movement, touch joystick, follow camera, FPS and error display.** Floating joystick, look drag,
  jump, double jump and glide, sprint, camera that avoids terrain, FPS and draw-call readout, on-screen
  error panel, pause menu with low-quality toggle. Keyboard and mouse work too.
- [x] **2. Water with giant waves and buoyancy.** One wave function, written once and compiled for both the
  shader and physics. A test renders it on the GPU and compares: largest difference under 1 mm. Trochoidal swell,
  travelling giant waves, sheltered shallows, foam, shoreline wash, depth colour, light through crests. Crates,
  barrels, logs and buoys float, tilt and get carried. The player skims at speed and swims when slow.
- [ ] 3. Four powers
- [ ] 4. Destructible ruins
- [ ] 5. Creature and island challenge
- [ ] 6. Polish and performance

## Could not test

- **Real phones.** Everything here ran in desktop Chromium emulating a phone, with a software renderer. Touch
  events are real browser touch events, but frame rate, heat, GPU driver quirks and thumb comfort are unknown.
