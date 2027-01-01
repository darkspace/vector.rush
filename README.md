<div align="center">

# vector.rush

**A neon light-cycle arcade game that runs in your browser.**

Race through a 3D city, leave a trail of light behind you, and don't hit anyone else's.

### [▶ Play online](https://vector-rush-server.web.app/)

No install and no account. Play online against other people and CPUs, or try the [standalone build](https://darkspace.github.io/vector.rush/) (CPUs only).

![Vehicles leaving blue and yellow light trails on a speedpad](docs/screenshots/light-trails.jpg)

</div>

## How a session plays

1. **Collect the magnetrons.** There are 100 on the city's speedpads. Jump into them to score; the faster you are going, the more each is worth, and quick pickups in a row build a streak of up to 5×.
2. **Shut down the reactor.** Once the last magnetron is gone, everyone has to grab the key in their own color. Then the city powers down and the buildings drop away.
3. **Survive four rounds.** Each one has two parts:
   - **Creature hunt:** beat the creatures of the round to turn them into white spires, then collect the spires. Jump close to a Seeker, a playful half-animal, half-machine flyer, and it follows you: your trail grows 5× as long (from 20 to 100 units), until you crash. [Every round brings different creatures](#creatures).
   - **Perimeter race:** claim your three spires before the others to bring part of the city back.
4. **Restore the reactor.** Collect your spires and your key to bring back the rest of the city, and see the final scores.

Hit a building, a wall or a light trail and you crash. Hold <kbd>↓</kbd> to rewind to before it happened, or respawn and keep going.

| Creature hunt | The city coming back |
| :---: | :---: |
| ![Worms on a dark grid, with white spires where some were caught](docs/screenshots/worm-hunt.jpg) | ![Buildings rising from the grid around the reactor](docs/screenshots/city-rebuild.jpg) |

### Creatures

| Round | Creature | How to beat it |
| :---: | --- | --- |
| 1 | Worms | Close a loop of trail around one. |
| 2 | Centipede | Drive into its side to cut it in two. Loop a half to freeze it, then loop it again before it thaws. |
| 2 | Light Moths | They eat the end of your trail. Lead them past the power collector. |
| 3 | Hunters | They scare off your Seeker, then clamp on and slow you down. Drive under any trail arc (full or partial) to shake one off. |
| 3 | Jellyfish | Jump through one while it dips low. |
| 4 | Strider | A giant walker. Loop all four feet to lock its legs. |
| 4 | Shield Crabs | The shield always faces you. Get around behind it and drive into its back (a befriended Seeker will hover in front of it to hold its gaze). |

The CPUs hunt too, but whatever you get close to is yours: they back off until you have beaten it or moved on.

## Controls

| Action | Keyboard | Gamepad |
| --- | --- | --- |
| Steer | <kbd>←</kbd> <kbd>→</kbd> | Left stick or D-pad |
| Speed up | Hold <kbd>↑</kbd> | RT or D-pad up |
| Brake, then rewind | Hold <kbd>↓</kbd> | LT or D-pad down |
| Jump | <kbd>Space</kbd> | A |
| Change lanes | Hold <kbd>Shift</kbd> and steer | Hold X and steer |
| Respawn, skip intro | <kbd>Space</kbd> or <kbd>Enter</kbd> | A |
| Switch camera | <kbd>&lt;</kbd> <kbd>&gt;</kbd> | LB / RB |
| Menu | <kbd>Esc</kbd> | Start or B |
| Chat and commands (online) | <kbd>Enter</kbd> | |
| Fullscreen | <kbd>F11</kbd> or <kbd>Alt</kbd>+<kbd>Enter</kbd> | |

In the overhead cameras, all four arrow keys steer. Phones and tablets get on-screen buttons in landscape. Type `/help` in the chat to list the commands. The standalone build hides the chat; add `?debug=1` to the address to show it.

## Vehicles

| Vehicle | Speed |
| --- | --- |
| Rover, Spectrum | Slower |
| Prototype, Interceptor | Standard |
| VTOL Drone, Holo Cycle | Fast |

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or newer.

```bash
git clone https://github.com/darkspace/vector.rush.git
cd vector.rush
npm install
```

There are two builds of the same game:

| | Standalone | Online |
| --- | --- | --- |
| Play against | CPUs | CPUs and other people, up to 4 per session |
| Needs a server | No, any static web host will do | Yes, Node.js |
| Build | `npm run build:standalone` | `npm run build` |
| Run locally | `npm run preview:standalone` | `npm start`, then open <http://localhost:8000> |
| Output | `public-standalone/` | `public/` and `dist/` |

The standalone build has to be served by a web server; opening its `index.html` from disk doesn't work. It saves your scores and CPUs in the browser.

The online server can be configured with environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8000` | Port to listen on |
| `INACTIVITY_TIMEOUT_MINUTES` | off | Remove players who have been idle this long |
| `LEADERBOARD_FILE` | `data/leaderboard.json` | Where the public leaderboard is saved |
| `PRIVATE_ROOMS_DIR` | `data/rooms` | Where private rooms are saved |

## How it works

The simulation runs at a fixed 30 steps per second and decides everything that happens. The client sends it your inputs and draws the result with [three.js](https://threejs.org). Both builds share the same simulation: online it runs in worker threads on the server, and in the standalone build it runs in a Web Worker in your browser.

| Folder | Contents |
| --- | --- |
| `src/sim` | Game rules, collisions, scoring and CPU players |
| `src/client` | Rendering, input, sound and menus |
| `src/server` | HTTP and WebSocket server for online play |
| `src/local` | Stand-in for the server in the standalone build |
| `src/shared` | Message formats and grid definitions |
| `scripts` | Blender scripts that generate the 3D models |

Run the tests with:

```bash
npm run build
npm run test:backends
node dist/server/headlessBotTest.js
node dist/server/headlessPerimeterTest.js
node dist/server/headlessGuardianModeTest.js
node dist/server/headlessWorkerPoolTest.js
node dist/server/headlessCreatureTest.js
```

Every push to `main` publishes the standalone build to GitHub Pages.

## License

[PolyForm Noncommercial 1.0.0](LICENSE.md). You may use, change and share vector.rush for any noncommercial purpose, as long as you pass on the license and the [notice](NOTICE). Commercial use needs separate permission.

three.js and ws are used under the MIT License.
