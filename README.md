# Stellar Diplomacy

Stellar Diplomacy is a Diplomacy-style game for two to six factions. Play an Admiral-only skirmish on one world or negotiate and fight across a solar system.

## Play in the browser

Install Node.js 22 or later. From this folder in PowerShell, run:

```powershell
npm.cmd start
```

Open **http://127.0.0.1:3210/**. The title menu opens skirmish setup, the Planet Maker, browser settings, or the LAN lobby join form. In skirmish setup, choose the game type, faction count, custom or generated maps, gateway pairs, obstacle quota, year limit, and victory target. Use **Preview system** to inspect the board before launching. A seed reproduces a board with the same settings.

- **1 Planet** gives each faction one free starship plus one per controlled starport every year and assigns them all to the sole world automatically. A strict majority of its metropolises wins at Settlement. The campaign skips imperial decisions and planetary reports.
- **Solar System Conflict** uses the usual planetary conquest rules and the setup’s planets-to-win target.
- **Agentic Conflict** uses the configured model roster for all factions. **Human Conflict** gives the seats to people. **Emperor** gives people the imperial decisions and briefings while configured LLMs play the Admirals. Emperor is available in Solar System Conflict.

For a human lobby, choose how many seats share the host’s device. The lobby shows a LAN address and code for the remaining players. Each remote player opens that address on the same network, selects **Join lobby**, and enters the code. The host can start after all seats are ready. On the shared device, each submission returns to a pass screen before another faction’s private view opens. Individual remote seats can refresh their tab to resume.

In Human Conflict, use **System diplomacy** from either map view to broadcast to all factions or send a private dispatch to one faction. Messages are available throughout the running game, including after a faction locks its choices. During Transit, Settlement, fleet placement, and imperial orders, the first completed faction submission starts the optional countdown for everyone else. A value of `0` leaves the phase untimed. On expiry, any unsubmitted armies hold, ships stay in orbit or reserve, and imperial orders default to a pass. The server listens on the local network by default. Use `npm.cmd start -- --host 127.0.0.1` for local-only play.

Use the campaign log and timeline to review decisions and their outcomes. Finished, stopped, and failed campaigns save under `replays/planetary/` and appear under **Saved campaigns**.

The orbital orrery follows the year shown in the timeline. Adjust **Orbital tilt** to change the camera angle. Hover over or focus a planet to read its authored description, if present. Select it to descend to its tactical map, where the same description appears beneath its name. Select **Solar system** to return to orbit. Enable **Sound** for orbital transitions, order confirmations, and live campaign cues such as landings, combat, captures, hazards, and victory. On the surface, click a region to inspect it, or tab to the map and use the arrow keys. Region borders show faction control, with gray for unclaimed regions and lime for Defense Droids. Tile colors show terrain. Diagonal hatching marks impassable tiles.

## Host human games on Render

Set `PUBLIC_HUMAN_ONLY=true` in your Render Web Service's **Environment** settings and deploy with `npm start` as the Start Command. The server listens on `0.0.0.0` and uses Render's `PORT`. Render supplies `RENDER_EXTERNAL_URL` for the default `onrender.com` address. Set `PUBLIC_ORIGIN` to your full HTTPS origin if you also use a custom domain or another HTTPS host.

Create a lobby on the deployed site and give your friends its URL and lobby code. Anyone with the code can claim an open seat before the host starts. The hosted build skips model configuration and accepts only Human Conflict lobbies. Maps in the deployed catalog are available. Planet Maker JSON imports and the saved replay archive are local-server features. Online participants can review the timeline in their lobby. Lobbies are held in memory, so use one service instance and finish the game before restarting or deploying again.

## Custom planets

Choose worlds under **Custom planets** in Campaign Setup, then preview or launch. Selected worlds occupy slots in the total planet count, and the generator fills the remaining slots. The generated gateway and obstacle settings apply to the generated worlds. Authored worlds use the terrain, resources, and paired gateways from their Planet Maker exports. Palettes and painted hexes also carry over to the surface map. Gateway links use matched numbers and dashed lines. Each authored world counts as one planet toward victory, including its moons.

Open **Planet Maker** on the title menu to use v3. The **Weapons Depot** (W) and **Stronghold** (F) tools toggle a structure on its own playable hex. Export the map and choose **Import Planet Maker JSON** under **Custom planets** in Skirmish Setup to use it in a match. Older exports with **Weapons Depot** or **Stronghold** in the Special marker list still import. Imported maps stay in the current setup, and a saved campaign replay contains its board.

To block orbital operations on one planet or moon, use **Special** on an assigned hex on that body, choose **No Orbital Operations**, and save the marker. Regular ships and flagships assigned to the planetary system can still land and support on its unmarked bodies. Neither can land on the marked body, support an army there, or support an advance into it. Starports on a marked body still contribute fleet capacity.

- **Aquarius** flips its marked Ocean Fords after two completed years, before Years 3, 5, and so on. Flooded fords become neutral and remove any armies left there. Year-start supply replaces lost armies at vacant controlled metropolises, even after a faction loses its last local unit to the flood.
- **Bastion-3 and Bastion-9** each start with a scripted Defense Droid army on each Automated Defense Hub. The droids take ground actions only and receive one army slot per owned Hub. Metropolises and starports do not supply them. Empires win by taking the metropolises outside the Hub regions. Bastion-3's North and South Flak Batteries each have one starport. Bastion-9's Bastion Core has one metropolis and two starports.
- **Arrakis** adds two spice starports to one marked desert before yearly fleet assignments. Spice starports stack and persist until destroyed. After Turn 4 on Arrakis, two distinct marked deserts are struck, clearing armies, spice starports, and ownership.
- **Ganymede** floods and opens both tidal basins together. Both start flooded, open in even-numbered years, and flood in odd-numbered years. Flooding clears any armies on the basins and returns control to neutral.
- **Gundhimir Singh** has two gateway pairs linking Gundhimir to the poles of its crystal moon. After Turn 2, armies occupying or supporting The Great Shroom and ships providing orbital support there switch to a randomly chosen different faction present on the world. Surviving units return to their original faction after Turn 4 Settlement, before supply adjustments.
- **Phobos** has two playable moons joined by its authored gateway pair. The gas giant has no land map.
- **Piety** falls at the first Settlement after a faction has held The Great Throne continuously for four full turns. The turn an army arrives starts the clock, and a vacancy or a change of faction resets it. Opening claims and starship landings exclude the Throne. Orbital support cannot defend it or strengthen an attack into it.
- **Umbria** has Permanent Darkness across the whole planet. Factions see their own armies and public region ownership. Opposing army positions and movements are hidden. Hidden armies can block a move, landing, or retreat. Spectators and replays show the full board.
- **Chronaxis** links the Prime Mover to two rotating destinations. The Minute Hand visits the cities of Twelve, Three, Six and Nine on turns 1–4 each year. The Hour Hand visits Brass Cathedral, Right Escapement, Meridian Station and Left Escapement in successive years, then repeats. Both links work in either direction.
- **Graveyard of Kings** grants a free flagship to the faction that controls both Eternity Bow and Eternity Stern at year-end. It joins their fleet for the next year, can deploy to any open world, and leaves their regular fleet allowance available.

The terminal runner accepts repeatable options such as `--custom-planet arrakis --custom-planet phobos`.

## How the campaign works

At the opening, Emperors issue public decrees in Agentic Conflict and Emperor mode. Human Conflict begins with planet preferences. Every faction gets a foothold, then the remaining slots fill by preference rank. Admirals pick available metropolises in rank order with ties broken by the map seed. Each claim starts with one army. Generated worlds with 3–4 metropolises admit up to two starting factions, 5–6 admit three, 7–8 admit four, 9–10 admit five, and 11 or more admit six. A generated single-planet campaign guarantees enough metropolises for its roster. Authored worlds use their exported starting limits and need nine or eleven eligible starting metropolises to allow five or six factions, respectively.

Each controlled starport supplies one regular starship. Year 1 includes one automatic bonus ship per faction and skips imperial orders. Each solar year starts with two rounds of public or private deliberation for AI Emperors, or three rounds with five or six factions. Human players negotiate while choosing orders.

From Year 2 onward, each Emperor privately chooses one action or passes after negotiations. Choices are revealed together before fleet assignments and last only for that year.

- **Trade Agreement** gives another faction one extra regular starship at no cost to your fleet. You can offer one even with no starports. Multiple gifts stack, and promises to reciprocate are nonbinding.
- **Sanction** prevents a rival from sending regular ships to one open planet. This includes ships received through trade.
- **Commission** exchanges two ships supplied by controlled starports for one flagship. Incoming trade ships arrive after commissioning. Flagships ignore sanctions.

Several ships can deploy to the same planet, and ships can stay in reserve. Assignments are revealed together. Emperors then privately brief each Admiral with an army or assigned ship on an open planet.

Each active planet plays four turns, alternating Transit and Settlement. In Transit, Admirals submit ground orders and orbital missions together. Regular starships support and land at strength 1. Flagships support and land at strength 1.5. A ship can land at a vacant friendly metropolis or a vacant neutral or friendly starport. A flagship can land at a vacant starport of any owner. Landings compete against other landings and advances at full strength. Ties bounce. Landed units appear as walkers, take orders starting the next turn, use their own supply slots, and expire after the final Settlement. At Settlement, armies claim occupied regions. At year start, vacant controlled metropolises replenish missing regular armies up to local supply. Factions with a presence can still adjust armies at Settlement.

Regular armies have strength 1 and elites have strength 1.5. Ground support adds the supporting army’s strength. A stronghold adds +0.5 defense to an army ordered to hold there. At year start, each controlled weapons depot trains a different randomly chosen army on that planet as an elite for the year, if one is available. A star marks both elite ground armies and the elite walkers landed by flagships.

Adjacent hexes form named regions. Each region is one space and holds at most one army. Armies move, support, and retreat between neighboring regions. Mountains and oceans are impassable. Ground orders resolve simultaneously across planets.

Each hex holds at most one feature. Each gateway has exactly one partner, forming a bidirectional link between two surface regions. A generated region holds at most one feature of each kind, while authored maps can put several gateway endpoints in a region on distinct hexes. A generated planet starts with zero, two, or three gateways, and their regions never share a hex border. Only metropolis regions can stay playable with a single hex on generated worlds. The obstacle quota defaults to 20% of each planet's hexes. The generator can fall short of that quota because it converts whole, resource-free regions and keeps playable terrain connected.

Owning every metropolis on a planet permanently secures the world and all its starports. Its gateways and deployment slots close. Factions that secure their second planets in the same Settlement share the victory. The year limit can end a campaign without a winner.

With **Planet diplomacy** enabled, each Transit has zero local deliberation rounds with up to two present factions, one with three, and two with four or more. A faction with only starships skips the first of two rounds. A faction needs an army or an assigned ship to take local decisions.

The **Admiral** sees the local board, relevant gateway endpoints, and a private planet notebook with the Emperor’s briefing and live intel on metropolis control and combat strength. At year end, each Admiral files a private report in the **Emperor’s** solar notebook alongside live intel on planet captures, fleet sizes, and footholds. Reports and briefings stay private and are excluded from replays.

## LLM presets

**Three Luna players on Ganymede.** Start the server with the three-seat preset and one-planet defaults.

```powershell
npm.cmd start -- --config agents.luna3.json --planets 1 --custom-planet ganymede
```

Choose **Create skirmish** from the title menu. Skirmish setup opens with **Agentic Conflict**, **1 Planet**, and **Ganymede** selected. Choose **Launch skirmish** to play. A custom world must have enough starting slots for the factions selected for its campaign.

**Four Luna players.** Sign in to the Codex CLI locally, then run:

```powershell
npm.cmd start -- --config agents.cli.json
```

Choose **Agentic Conflict** or **Emperor** in skirmish setup and select the faction count. The game uses the first seats in the configured roster and supports up to six seats. To run the same preset in a terminal:

```powershell
npm.cmd run agents -- --config agents.cli.json --max-years 1
```

**Custom providers.** Copy `agents.example.json` to `agents.local.json`. Set `provider` to `http`, `codex`, or `antigravity` and supply a `model` ID. An HTTP provider uses a full OpenAI-compatible chat-completions `endpoint`. If it requires a bearer token, set `apiKeyEnv` to the corresponding environment variable name. For a CLI provider, use `executable` if the command is installed outside PATH. Each seat can override defaults.

**Local Qwen on Windows.** The launcher looks for llama.cpp in `%LOCALAPPDATA%\AphelionAccord\llama.cpp` and the GGUF weights in `%LOCALAPPDATA%\AphelionAccord\models`. Run the model and game commands in separate terminals. Both model sizes use port 8081. [llama.cpp Windows CPU release](https://github.com/ggml-org/llama.cpp/releases/tag/b12973) · [Qwen 4B weights](https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/blob/892322e1c0d25bf63f43c26df479b666d74e7a1b/Qwen3-4B-Instruct-2507-Q4_K_M.gguf) · [Qwen 3B weights](https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/blob/cc1e68eea5f05f88f41a6de1fc73110178f23715/qwen2.5-3b-instruct-q4_k_m.gguf)

```powershell
npm.cmd run model -- 3b
npm.cmd start -- --config agents.qwen3b.json
```

For 4B, use `npm.cmd run model -- 4b` with the `agents.qwen.json` preset. The local seats share an inference server, so each decision on a CPU can take several minutes.

## Terminal and tests

```powershell
npm.cmd run agents -- --demo --seats 4 --seed first-frontier --planets 4 --gateways 2 --obstacle-percent 20 --max-years 2
npm.cmd test
```

Run `npm.cmd run agents -- --help` for options. Repeat `--faction-name "Name"` in seat order to rename factions, or pass `--no-diplomacy` to skip the conference phase.
