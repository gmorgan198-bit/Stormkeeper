# Progress

## Milestones

- [x] **1. Movement, touch joystick, follow camera, FPS and error display.** Floating joystick, look drag,
  jump, double jump and glide, sprint, camera that avoids terrain, FPS and draw-call readout, on-screen
  error panel, pause menu with low-quality toggle. Keyboard and mouse work too.
- [x] **2. Water with giant waves and buoyancy.** One wave function, written once and compiled for both the
  shader and physics. A test renders it on the GPU and compares: largest difference under 1 mm. Trochoidal swell,
  travelling giant waves, sheltered shallows, foam, shoreline wash, depth colour, light through crests. Crates,
  barrels, logs and buoys float, tilt and get carried. The player skims at speed and swims when slow.
- [x] **3. Four powers.** Surge raises a real wave that sweeps the sea and carries bodies, or drenches a cone on
  land. Gale shoves things and lifts the caster. Frost freezes a walkable floe and calms the water under it. Bolt
  seeks a target, blasts it, and spreads through water. Cooldowns show on the buttons.
- [x] **4. Destructible ruins.** 116 blocks on two islands. three-pinata cuts four block shapes at load; pieces become
  Rapier convex hulls. Blocks know what holds them up, so knocking out a column drops its lintel. Frost makes
  stone brittle. Hard landings shatter. All stone is one draw call; debris is capped and recycled.
- [x] **5. Creature and island challenge.** An original skinned model built from code: one mesh, 24 bones, ink outline,
  simulated scarf. Idle, run, sprint, skim, swim, jump, glide, four casts and a victory pose, all cross-faded.
  Challenge: light three beacons (Bolt, Frost, Gale) while gloomlings drain the Heartstone, then break a giant
  wave with Surge. Win, lose, rank, best time, replay. An automated run wins it with the real powers; another
  confirms that doing nothing loses in about two minutes.
- [x] **6. Polish and performance.** Synthesised sound, rain and lightning as the storm builds, vibration, title
  flight, installable full-screen app, shaders compiled before play starts. Resolution lowers itself when frame
  rate drops and recovers later. GitHub Pages workflow.

## Powers, second version

The first powers fired in one frame and were over in half a second. Each one now builds, releases, changes and leaves something behind.

- **Frost.** A front feathers across the water in 2.3 s with 30 interlocking plates hardening behind it. The sheet is
  slippery, cracks after 12 s, breaks into floating plates that tip underfoot, and melts by 24 s. On land it whitens grass
  and trees and pushes up crystals.
- **Surge.** Streams spiral up for a second, then a wall rises, throws its lip and collapses. At sea it rides on the shared
  wave function, so physics and drawing still agree. The crest shape of all travelling waves is rounder now.
- **Gale.** A whirlwind lives for 7.5 s, leans towards the turbine and gloomlings, combs the plants, takes loose bodies up,
  pulls stones off ruins, and becomes a waterspout over the sea.
- **Bolt.** Cloud and hand charge for 0.95 s, a dim leader steps down for 0.4 s, then four strokes share one channel.
  Current crawls over ground and nearby bodies, branches over water, and leaves a cooling scorch.
- The giant wave approaches a little slower, to allow for the longer casts.
- Fixed: the sky used to show through shallow water as a hard line off the beach.

## Living ground and combinations

Land and sea now remember what happens to them. A grid over the whole map holds ice, wetness, fire, scorching and electric
charge. Powers write to it, it changes by itself, and the drawing, the player and loose things all read the same values.

- **Ice, third version.** The 30 rigid plates are gone. The sea itself freezes: one continuous surface that joins the beach,
  carries weight, holds floating things fast, thins from its rim, opens into rounded floes and melts after about 27 s.
  It lifts out anyone it forms around, and swimmers can climb onto it. The old plates could not be climbed: a swimmer's feet are
  1.3 m under water, so their sides were a wall. The old test missed that because it dropped the player on from above.
  The new one swims up and runs across. Ice is also less slippery.
- **Whirlwind.** It raises a mound in the sea (part of the shared wave function, so things float up it), draws ropes of water
  up, rains it on land and drops the rest as it dies. It tears lumps out of ground and ice.
- **Fire.** Bolt lights dry grass. Fire spreads downwind, weakens as it goes, leaves ash, and the grass grows back. Water, frost and
  storm rain put it out. It harms gloomlings, not the player or the Heartstone.
- **Wetness.** Surge and rain soak the ground, thawed frost leaves it wet, and wet ground conducts Bolt.

| Combination | Made by |
|---|---|
| Waterspout, then Downpour | Gale over the sea |
| Blizzard | Gale over ice: freezes its path and what it touches |
| Firestorm | Gale through fire: spreads it |
| Thunder twister | Bolt at a whirlwind: it lashes out at whatever is near |
| Live wave | Bolt at a Surge: the crest carries current |
| Ice tide | Surge through ice: carries the pieces and the cold |
| Shatter | Bolt at ice: breaks a hole |
| Live ground | Bolt at wet land |
| Wildfire | Bolt at dry grass |
| Steam | Water or frost on fire |

## Exploring and fighting

The island defence (milestone 5) is gone, as asked. The beacons, the timer and the final wave went with it; what follows replaces them.

- **The island.** The main island is twice as wide, with a 30 m mountain, a waterfall, a pool, an inlet, graded stone paths and nine
  places to walk to. Landmarks: a turbine at the summit, a ring of standing stones, a lighthouse, a bridge, giant bones and a wrecked boat.
  The two outer islands are places ten and eleven. Springy mushrooms throw you upward.
- **Something to find.** Nine chests: one behind the waterfall, five sealed until the right element is used nearby, three sealed until the
  place is cleared. 64 shards. Hearts and power grow. The map shows what you found and lets you travel there. Saved on the device.
- **Foes.** Gloomlings lunge, Hexers throw orbs that wind sends back, Boulderbacks slam ground that is marked first. Murkmaw guards
  Ember Hollow and the Storm Warden guards Stormwatch. They give up if you leave.
- **Powers, third version.** One element in hand, used four ways: held stream, quick burst, great power (the earlier four), and its
  own second jump. Everything in the combinations table above still works.
- **Controls.** One large button, a burst button with its two recharges on it, an element wheel that slows time, lock-on, hearts, a goal
  with an arrow, place names, health bars, and a menu with map, powers and settings.
- **Movement.** Lower pull at the top of a jump, a slower and eased fall, a softer glide. Landings squash and bounce on a loose spring.
  Turns lean up to about 30 degrees. Feet are planted and the legs solved from them, and the upper body, tail and arms follow on springs.
  Also new: idle habits, a somersault on the second jump, and a head that watches what is near.
- Trees between you and the camera thin out.

## Fire, space and dodging

- **Two new elements**, open from the start, each with a stream, a burst, a great power and a second jump (see README). Fire burns on
  after it lands, melts ice, lights grass and feeds whirlwinds. Starlight slows foes; a black hole pulls in foes, loose things and orbs.
- **Dodge.** A roll on land, a tumble in the air (once per jump), a dive in water. It goes where the stick points, or backwards. Untouchable for 0.34 s,
  ready again after 0.85 s. A blow avoided that way slows time for a moment and refills the burst.
- **Guardians** are easier to read: a quarter longer to wind up, 13% less health, and after enough harm they stagger for 3 s, take a third
  more damage and drop a healing spark.
- **Animation.** A front crawl with body roll, high elbows and a flutter kick, and an upright tread when still. Gliding lies flat on sails of
  light between arms and hips that fill with air and bank. Running has a longer arm drive, counter-turning shoulders, footfalls with weight, dust
  and sound, and a proper skid to a stop. Powers are cast from a braced stance.
- **Interface.** Dodge button, six-way wheel, button size, look speed and vibration settings, press and ready animations, a pale trail on
  the guardian's bar, move names shown beside their buttons, and a goal that shrinks to an arrow after a few seconds.

## Problems met and what was done

- three-pinata leaves small holes in the caps of cylinders. Each piece is convex, so its surface is rebuilt from the
  convex hull of its points. A test checks that pieces add up to the whole block.

- The first finale was too hard: three hits were needed on one wave, and the automated player lost. Damage to the wave
  now carries over to its next attempt, and gloomlings drain more slowly.

- An early draft of the deploy workflow used action versions that depend on Node 20, which GitHub has since removed. It now
  uses the current ones.
- The build cannot change GitHub Pages settings from here, so switching Pages on is a manual step (below).

## Measurements

From `npm run bench`, desktop Chromium with the CPU slowed 4x, game logic and physics only:

| Scene | Median | 95th percentile | Worst |
|---|---|---|---|
| On the island | 2.5 ms | 3.3 ms | 4.9 ms |
| Storm, giant wave and 12 foes | 2.8 ms | 4.2 ms | 11.8 ms |
| Water stream at a crowd | 3.2 ms | 4.9 ms | 7.1 ms |
| Chain lightning | 3.1 ms | 4.3 ms | 6.6 ms |
| Flame breath and a black hole | 3.0 ms | 5.0 ms | 8.2 ms |
| Ruins collapsing after a great bolt | 6.9 ms | 10.5 ms | 16.7 ms |
| The first four great powers at once | 4.2 ms | 6.4 ms | 9.7 ms |
| Grass fire with two whirlwinds | 3.4 ms | 4.5 ms | 6.7 ms |

The speed of the test machine varies from day to day by up to three times, so compare rows with each other, not with older tables.

Drawing, looking across the island: 85 draw calls and 287k triangles on high, 67 and 160k on low. Download: about 1.9 MB
compressed, most of it the physics engine.

## Publishing: steps for the repository owner

1. In the repository on GitHub: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
2. Merge `claude/beautiful-sagan-0qjre7` into `main`. That push builds, tests and publishes.
3. Play at `https://gmorgan198-bit.github.io/Stormkeeper/`. If the merge came before step 1, open **Actions > Build and
   deploy** and re-run it.

## Could not test

- **A real phone.** Everything ran in desktop Chromium emulating one, with a software renderer. Touch events are real
  browser touch events, but frame rate, GPU time, heat and battery on Android are unknown. The CPU numbers above
  leave out drawing.
- **GPU driver differences.** Shaders ran on SwiftShader only, not on Adreno, Mali or PowerVR.
- **Sound.** The code runs without errors, but nobody has listened to it. Volumes and tone are guesses.
- **Vibration, full screen, Add to Home screen, and Android's edge-swipe back gesture** near the joystick.
- **Difficulty and balance with a person playing.** Tests check that each foe can hurt and be hurt, that slams can be dodged and that every
  path can be walked. They do not play a guardian fight from start to finish. Damage, health and timing are guesses.
- **How the controls feel under real thumbs**: button sizes, the wheel, sliding on the big button to aim, and lock-on.
- **Whether the new guardian tuning is right.** Tests check staggering, dodging and damage, not a whole fight.
- **How the movement feels.** Poses were checked in still frames, not by watching it run at full speed.
- **Saved progress** was tested by reloading, not across a browser update or with storage blocked.
- **Automatic resolution scaling** is unit tested, but not seen reacting to a real slow GPU.
- **The new powers on a real phone.** Their transparent layers fill much of the screen, which only a phone's GPU can judge.
  Ice, fire and wet ground add work for each pixel of sea and land they cover.
- **Whether the combinations are easy to find in play.** Tests cast them in the right order; a person has to discover them.

## Ideas for later

- Defending points again as an optional event, more islands, control size and sensitivity settings.
