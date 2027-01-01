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

## Light, Cinder Isle and boons

- **Day and night.** Twelve minutes from one sunrise to the next. Sun and moon cast the shadows, and the fog, sea, foam, ice and spray
  follow them. Night brings stars, a moon, drifting northern lights, fireflies over the grass and brighter lamps, and strays come more often.
  Resting at the Heartstone skips to nightfall or morning.
- **Glow** on high quality, from the `postprocessing` library. Lava, lightning, crystals and the creature's markings spill light. It has its own
  switch, and turns itself off before sharpness is lowered when the frame rate drops.
- **Cinder Isle.** A volcano with lava that singes and throws you out, and that ice turns into a floor. Three altars answer to fire, space and
  water, and open the gate to the Kiln.
- **Cinderlings** run at you and explode, which sets off others close by. Cold puts them out.
- **Scoria**, the third guardian, swims in the lava, spits, throws itself at you and lies stuck when it misses. Water hurts it most and fire
  hardly at all. It calls a brood at two thirds and at one third of its health, and makes the floor erupt.
- **Boons.** Fourteen, offered three at a time. Saves from before this version are owed a choice for each level and guardian already won.
- Fixed: being carried somewhere by the map or after a fall did not give back the dodge in mid-air.

## Shaping the world

- **The ground moves for good.** It is a height grid that powers can push down, pull up, tear and melt, and the player, foes, plants, loose
  things and the map's rules all stand on the result. Craters show topsoil, clay and rock by depth. Trees are uprooted whole. Scars last
  a few minutes, then close while nobody is near. Ground under buildings, lamps, altars and chests does not give way.
- **The sea is simulated** in a square around the player. What is pushed aside stands as walls, and falls back, breaks and sloshes by
  itself. The sea bed is real ground down to 14 m, with sand, weed and shells. At rest the simulation switches off.
- **The open hand**, a new button, one move for each element, steered by looking and limited by a grip that refills.
- **Earth**, a seventh element with the usual stream, burst, great power and second jump.
- **Older powers leave marks too**: the phoenix, the black hole, falling stars, thunderclap and Skybreaker dig craters, and over the sea they dent it.
- **Three hidden chests**: two on the sea bed and one under the grass. Two boons: Aftershock, and a longer grip.
- **The ground is drawn in tiles**, so what is behind the camera is skipped. Grass and trees were still one piece each at this point.

## In the hand, and kept journeys

- **Taking things up.** A tap on the open hand brings the element in use over the palm: a boulder out of the ground (which keeps the hole), a ball of
  water, a block of ice, a fireball, a knot of lightning, a ball of wind or a black hole. It hangs on a spring, so heavy things lag.
- **Turning it into something else.** Any element can be worked in. Rock burns, melts, cools to obsidian, frosts over or carries a charge. Water
  freezes from its surface inward. Whatever can break breaks into 40 pieces, drawn in one call, which keep what they were made of.
- **Throwing with a finger.** The speed of the flick sets the distance, its direction the aim, and its bend the curve. Circles wind it up, resting makes it
  grow. A dotted line and a ring show where a plain throw would land. It leans towards whoever stands near where it was thrown.
- **In flight** it is steered by the view, hurried, called back, sent after another foe, or burst. Flat throws skip on the sea.
- **Black holes** from size 0.5 to 3. Pull, reach and time open all grow with size. Large ones pull up trees, tear the ground and heap the sea.
- **Kept journeys.** Written by itself every 20 seconds out of a fight and on leaving, with the place, hour and element. Three slots, a restart that asks first, and a spare copy
  of the journey last left. Older saves still open.
- **Only what is in view is drawn** of grass, trees and rocks. They are sorted into areas, and each frame the ones in view are packed to the front of
  a single mesh, so there are no extra draw calls. Grass thins with distance. On the beach that saves about 23k triangles on high and 8k on low.

## Problems met and what was done

- Splitting grass and trees into a mesh for each area took the beach from 145 to 232 draw calls. Packing the visible ones into one mesh replaced it.
- A held black hole that was still being carried dug up the ground under its owner. It now waits until it is thrown.

- The parted sea first stayed open as a hole that spread. Neighbouring cells of the simulation reckoned the flow between them differently,
  so water was lost. They now share one figure, and tests check that the sea closes and comes to rest.
- Rebuilding solid ground while digging caused hitches. Drawing is rebuilt 24 times a second, and the solid part one tile at a time.

- On a phone, a black block covered much of the view and followed the player. The likely cause: the creature's rim light took a power of a number
  that rounding can push below zero, which gives "not a number" on some graphics chips, and the glow's blur spread that pixel.
  Planting one such pixel here gave a matching picture. All such sums are now kept at zero or above, and the glow
  discards broken pixels and fills them from their neighbours. The test machine never makes such pixels by itself, so a test plants one.
- Three.js shares a compiled shader between materials whose patch code reads the same. Scoria first came out with the purple rim of other
  foes for that reason. The rim colour is now a value passed in, not text in the shader.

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
| On the island | 2.6 ms | 3.5 ms | 5.8 ms |
| Storm, giant wave and 12 foes | 3.1 ms | 4.2 ms | 7.8 ms |
| Water stream at a crowd | 3.4 ms | 5.0 ms | 30.3 ms |
| Chain lightning | 3.2 ms | 4.5 ms | 5.9 ms |
| Flame breath and a black hole | 3.2 ms | 5.0 ms | 8.9 ms |
| Ruins collapsing after a great bolt | 6.5 ms | 9.1 ms | 15.0 ms |
| The first four great powers at once | 4.1 ms | 6.2 ms | 11.4 ms |
| Grass fire with two whirlwinds | 3.2 ms | 4.4 ms | 4.9 ms |
| Scoria at night | 2.4 ms | 3.0 ms | 4.6 ms |
| Parting the sea | 7.5 ms | 9.8 ms | 14.3 ms |
| Digging, then a volcano | 6.5 ms | 17.4 ms | 19.1 ms |

| A giant black hole, thrown | 3.2 ms | 12.9 ms | 13.9 ms |
| Forty burning shards | 3.1 ms | 13.3 ms | 15.3 ms |

The last four rows are from later days, when the island row read 3.1 and 3.4 ms. While the sea is in motion, every scene costs about 4 ms more.

The speed of the test machine varies from day to day by up to three times, so compare rows with each other, not with older tables.

Drawing, over seven views: 78 to 145 draw calls and 184k to 284k triangles on high, of which the glow is about 15 calls, and 42 to 115
calls and 94k to 174k triangles on low. Something in the hand adds a few calls. Download: about 2 MB
compressed, most of it the physics engine.

## Publishing: steps for the repository owner

1. In the repository on GitHub: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
2. Merge `claude/beautiful-sagan-0qjre7` into `main`. That push builds, tests and publishes.
3. Play at `https://gmorgan198-bit.github.io/Stormkeeper/`. If the merge came before step 1, open **Actions > Build and
   deploy** and re-run it.

## Could not test

- **Flicking, curving and winding up with a real thumb.** Tests send real touch events at made-up speeds. How fast a flick has to be, how strongly it curves,
  and how easy the held thing is to catch with a finger are guesses until someone plays it on a phone.
- **A giant black hole on a phone's GPU.** It can fill most of the screen with see-through layers.
- **Whether the new throws are too strong** for the guardians, or make the older powers seem weak.
- **Saves on a real phone.** Chrome can clear a site's storage when the phone runs low. The game asks it not to, but it may refuse.
- **Shaping the world on a real phone.** The simulated sea and the rebuilding of ground were timed with a slowed processor only. Digging is the
  likeliest place for a short hitch. The walls of water fill the screen with a costly shader, which only a phone's GPU can judge.
- **How the open hand feels**: steering by looking, how long the grip lasts, and whether its button sits well under a thumb.
- **A real phone.** Everything ran in desktop Chromium emulating one, with a software renderer. Touch events are real
  browser touch events, but frame rate, GPU time, heat and battery on Android are unknown. The CPU numbers above
  leave out drawing.
- **GPU driver differences.** Shaders ran on SwiftShader only, not on Adreno, Mali or PowerVR.
- **What glow costs on a phone's GPU**, and whether switching it off by itself happens at the right moment. Only the switch was tested.
- **Scoria from start to finish.** Tests check each of its moves, its reach, its weakness, its brood, and that it can be beaten, not a fair fight
  by a person. The same goes for how boons add up when several are held.
- **Night on a real screen outdoors.** It was made to be readable, but only judged from screenshots.
- **Sound.** The code runs without errors, but nobody has listened to it. Volumes and tone are guesses.
- **Vibration, full screen, Add to Home screen, and Android's edge-swipe back gesture** near the joystick.
- **Difficulty and balance with a person playing.** Tests check that each foe can hurt and be hurt, that slams can be dodged and that every
  path can be walked. They do not play a guardian fight from start to finish. Damage, health and timing are guesses.
- **How the controls feel under real thumbs**: button sizes, the wheel, sliding on the big button to aim, and lock-on.
- **Whether the new guardian tuning is right.** Tests check staggering, dodging and damage, not a whole fight.
- **How the movement feels.** Poses were checked in still frames, not by watching it run at full speed.
- **Saved progress** was tested by reloading, not across a browser update.
- **Automatic resolution scaling** is unit tested, but not seen reacting to a real slow GPU.
- **The new powers on a real phone.** Their transparent layers fill much of the screen, which only a phone's GPU can judge.
  Ice, fire and wet ground add work for each pixel of sea and land they cover.
- **Whether the combinations are easy to find in play.** Tests cast them in the right order; a person has to discover them.

## Ideas for later

- Defending points again as an optional event, more islands, control size and sensitivity settings.
