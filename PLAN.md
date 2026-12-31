# Stormkeeper: plan

A mobile-first 3D game for Android Chrome. You play the Stormkeeper, a fast, finned, scarf-trailing
guardian construct, and protect a small island chain with water, wind, ice and lightning.

## Player experience

- Left thumb: floating joystick. Right thumb: drag to look, four power buttons and jump.
- Full tilt sprints. At speed the Stormkeeper skims over the sea and can launch off wave crests.
- One session is about 3-5 minutes: wake three beacons while the storm builds, then face the giant wave.

## Stack (versions checked against each other)

| Package | Version | Use |
|---|---|---|
| three | 0.188 | Rendering (WebGL 2) |
| @dimforge/rapier3d-compat | 0.21 | Physics; inlined WASM, so no hosting quirks on Pages |
| @dgreenheck/three-pinata | 2.0 | Voronoi fracture, run once at load; pieces become Rapier convex hulls |
| vite / typescript / vitest | 8 / 7 / 5 | Build, types, unit tests |

Considered and left out:

- **three-mesh-bvh**: every ray in the game (camera, targeting) hits something Rapier already has a
  collider for, so a second acceleration structure would only cost memory.
- **three.quarks**: compatible, but one pooled particle draw call covers every effect here at a smaller
  download and a hard cap on particle count.

## Architecture

- `src/world/waves.ts` holds **the** wave function. Its body is written once in a subset valid as both
  GLSL and JavaScript, compiled into the water vertex shader and into the physics sampler.
- `src/physics.ts` wraps Rapier: fixed 60 Hz steps, interpolation for display, buoyancy sampling.
- `src/powers/` has four powers. Each acts on a shared set of targets: water, floating bodies, ruins,
  enemies, beacons.
- `src/world/ruins.ts` pre-fractures a few block shapes and draws all blocks and debris in one
  `BatchedMesh`.
- `src/creature/` builds the creature from code as one skinned mesh with procedural animation.
- `src/game/` has the challenge state machine, free of rendering so that it can be unit tested.

## Milestones

1. Movement, touch joystick, follow camera, FPS and error display
2. Water with giant waves and buoyancy
3. Four powers: Surge, Gale, Frost, Bolt
4. Destructible ruins
5. Animated creature, then the island challenge
6. Polish and performance, GitHub Pages

## Performance budget (mid-range Android)

- Pixel ratio capped at 1.5, with automatic resolution scaling below that
- Under 100 draw calls and about 250k triangles, one shadow map, no post-processing
- Debris: 70 pieces on high, 28 on low, recycled oldest first
- Low quality: no shadows, coarser water mesh, fewer particles, pixel ratio 1

## Rules

- All geometry, textures and sound are generated in code. No third-party art, no copyrighted characters.
- Reference art stays out of the repository.
- If something fails twice, note it in PROGRESS.md and take the simpler route.
