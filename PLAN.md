# Stormkeeper: plan

A mobile-first 3D game for Android Chrome. You play the Stormkeeper, a fast, finned, scarf-trailing
guardian construct, and explore a small island chain with water, wind, ice, lightning, fire, space and earth.

## Player experience

- Left thumb: floating joystick. Right thumb: drag to look, cast, burst, jump, and a dodge, an open hand that takes hold of the world, and a wheel for the seven elements.
- Full tilt sprints. At speed the Stormkeeper skims over the sea and can launch off wave crests.
- No timer. Find places, clear camps, open chests, beat two guardians. Progress is saved.

## Stack (versions checked against each other)

| Package | Version | Use |
|---|---|---|
| three | 0.188 | Rendering (WebGL 2) |
| @dimforge/rapier3d-compat | 0.21 | Physics; inlined WASM, so no hosting quirks on Pages |
| @dgreenheck/three-pinata | 2.0 | Voronoi fracture, run once at load; pieces become Rapier convex hulls |
| postprocessing | 6.39 | Glow, vignette and tone mapping on high quality (pmndrs, Zlib licence) |
| @fontsource/marcellus | 6.0 | Typeface for names (SIL Open Font License) |
| vite / typescript / vitest | 8 / 7 / 5 | Build, types, unit tests |

Considered and left out:

- **perfect-freehand** 1.2 (MIT, no dependencies): the shape of the line a finger leaves while it has hold of something.
- **n8ao, three-good-godrays**: more full-screen passes than a phone should carry, and the second does not accept three 0.188.
- **three-mesh-bvh**: every ray in the game (camera, targeting) hits something Rapier already has a
  collider for, so a second acceleration structure would only cost memory.
- **three.quarks**: compatible, but one pooled particle draw call covers every effect here at a smaller
  download and a hard cap on particle count.

## Architecture

- `src/world/waves.ts` holds **the** wave function. Its body is written once in a subset valid as both
  GLSL and JavaScript, compiled into the water vertex shader and into the physics sampler.
- `src/physics.ts` wraps Rapier: fixed 60 Hz steps, interpolation for display, buoyancy sampling.
- `src/powers/` has seven elements, each with a stream, a burst, a great power and a way of shaping the world (`shaping.ts`). All report what they hit in one form, which
  water, floating bodies, ruins, foes and seals answer in their own way.
- `src/world/ruins.ts` pre-fractures a few block shapes and draws all blocks and debris in one
  `BatchedMesh`.
- `src/creature/` builds the creature from code as one skinned mesh with procedural animation.
- `src/world/layout.ts` holds the shape of the land as one baked height grid, read by drawing, physics, plants, foes and the map.
- `src/world/earth.ts` moves that grid: craters, mounds, torn soil and molten rock, with firm ground under whatever was built. `terrain.ts`
  draws it in 49 tiles, each rebuilt when it changes and skipped when out of view.
- `src/world/swell.ts` is a live simulation of the sea around the player, 115 m wide, added to the wave function for drawing and physics alike.
- `src/game/journal.ts` has the rules of progress, free of rendering so that they can be unit tested. `adventure.ts` connects them to
  the world, `foes.ts` has the enemies and `finds.ts` the shards and chests.

## Milestones

1. Movement, touch joystick, follow camera, FPS and error display
2. Water with giant waves and buoyancy
3. Four powers: Surge, Gale, Frost, Bolt
4. Destructible ruins
5. Animated creature, then the island challenge
6. Polish and performance, GitHub Pages
7. Living ground and combinations of powers
8. Exploring: a larger island with places to find, foes and guardians, streams and bursts, new controls and movement.
   This replaced the island challenge of milestone 5
9. Fire and space, dodging, fairer guardians, swimming, gliding and running animation, sleeker interface
10. Day and night with glow, Cinder Isle with its altars and third guardian, and boons
11. Shaping the world: earth, a sea that parts, ground that is dug, melted and raised, and the open hand
12. In the hand: take an element up, turn it into something else, break it up, aim and throw it with a finger, and black holes
    of any size. Kept journeys. Grass, trees and rocks out of view are no longer drawn

## Performance budget (mid-range Android)

- Pixel ratio capped at 1.5, with automatic resolution scaling below that
- About 145 draw calls at most and 310k triangles on high (115 and 185k on low), one shadow map
- One post-processing chain on high only: glow at half size and below, merged with vignette and tone mapping into a single last pass.
  It is the first thing switched off when the frame rate drops. Low quality draws straight to the screen
- Debris: 70 pieces on high, 28 on low, recycled oldest first
- Low quality: no shadows, coarser water mesh, fewer particles, pixel ratio 1

## Rules

- All geometry, textures and sound are generated in code. No third-party art, no copyrighted characters.
- Reference art stays out of the repository.
- If something fails twice, note it in PROGRESS.md and take the simpler route.
