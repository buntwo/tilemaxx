# Tilemaxx

**Spot the bingo you almost missed.** Tilemaxx is a self-hosted Scrabble solver. Enter your board and rack, or start from a screenshot, then preview your best moves and see what your opponent could play back.

[Run locally](#run-locally) · [Docker Compose](#deploy-with-docker-compose) · [Word lists](#word-lists)

![Tilemaxx previews the 86-point REALIZED bingo next to the ranked move list, rack, and opponent reply estimates.](docs/screenshots/find-moves.webp)

## Find your next move

1. Choose a board and word list.
2. Type the played tiles or import a Scrabble GO or Wordfeud screenshot and review the result.
3. Enter your rack and select **Find moves**. Hover over a move on desktop or tap it on your phone to preview it.

## Beyond the highest score

- **Compare plays.** Check rack leave, bingo odds, and where strong replies could land. With an empty bag, calculate the best endgame line.
- **Pick up on another device.** Boards, racks, and tracked scores save to your local server. Review turns with their original board and rack.
- **Choose your rules.** Play on Scrabble, Super Scrabble, Words With Friends, Wordfeud, NYT Crossplay, or Lexulous layouts, or build your own.

<p>
  <a href="docs/screenshots/phone-preview.webp"><img src="docs/screenshots/phone-preview.webp" width="258" alt="Phone view with REALIZED previewed on the board and a Play button below it."></a>
  <a href="docs/screenshots/reply-heatmap.webp"><img src="docs/screenshots/reply-heatmap.webp" width="326" alt="Opponent reply heatmap after REALIZED, with example replies for a selected square."></a>
</p>

Open **UI guide** from the sidebar for annotated screenshots or read the [UI guide](docs/ui-guide.md).

<details>
<summary>Board, rack, and game controls</summary>

- **Board.** Select a square and type to advance in the current direction. Use Right or Down to switch direction, or tap the selected square again. Type a dot to skip a square and Space followed by a letter to place a blank. Hover over a played tile or hold it on a phone to check word scores.
- **Rack.** Select any slot to edit it. Space or `?` enters a blank, Delete clears the current slot, and Enter finds moves. Use **Rack tools** to hold tiles out of the search or simulate an exchange. **Unseen tiles** shows the combined tiles in the bag and other racks.
- **Screenshot import.** PNG, JPEG, WebP, HEIF, and HEIC are supported. Adjust the grid if needed and compare the recognized board with the original. Enter the rack separately. Import runs locally, preserves the rack, and can be undone.
- **Analysis.** Use **Analyze** to compare up to three plays. The app estimates bingos and opponent replies from the unseen tiles. Set the bag count in **Options** if you know it. When the bag is empty, Tilemaxx ranks moves by endgame swing and can search for an optimal line with the rules of your game. For Crossplay, clear **Opponent has a final turn** if they have already taken it.
- **Saved games.** Undo and redo board changes and plays. Switch games from the game title, duplicate a game to try an alternative, or archive a finished game. Wait for **All changes saved** before switching devices. If edits collide, you can keep the server version or save your local version as a separate game.

</details>

## Run locally

Install [Node.js](https://nodejs.org/) 22.13 or later. The project uses Node 24 LTS in CI and Docker. From the checkout, run:

```sh
npm ci
npm run dev
```

Open [http://localhost:4173](http://localhost:4173). On another device on your network, use the host computer’s LAN address with port `4173`. On iPhone, Safari’s **Share → Add to Home Screen** creates a shortcut.

For a production build without Docker:

```sh
npm run build
npm start
```

The defaults are `PORT=4173`, `HOST=0.0.0.0`, and `DATA_DIR=./data`. Set `HOST=127.0.0.1` to limit access to the host computer. Tilemaxx has no login or cloud account. Keep it on a trusted local network and leave its port closed to the internet.

## Word lists

Tilemaxx ships with **Wordnik (2021)** and **ENABLE**, so you can try it right away. Choose a list when you create a game. For league or tournament play, install the list your game uses.

For Danish, Dutch, German, Norwegian, and Swedish, see the [tile alphabet guide](docs/language-guide.md) for Scrabble and Wordfeud spelling and blank rules.

- **WOW24.** Download the [WGPO Official Words 2024 list](https://wordgameplayers.org/wgpo-official-words/) and import it under **Word lists**. You can also save it as `data/dictionaries/WOW24.txt` and restart. New games prefer WOW24 when available.
- **Grammalecte for French play.** Download the [Grammalecte 7.7 word list prepared by LetterUnmix](https://letterunmix.com/words/fr.d61940ba.txt) and import it under **Word lists**. You can also save it as `data/dictionaries/Grammalecte 7.7.txt` and restart. Classic Lexulous and Wordfeud can use it as a casual French word list.
- **Classic Lexulous.** Choose **Lexulous** as the **Board layout**, then select a **Language**. US and UK English share a tile bag. French and Italian have their own bags and letter values. Import any compatible word list manually. For Italian casual play, the [Morph-it!-derived Italian text list](https://github.com/FredrikBorgstrom/dict-it-it/blob/main/output/italian_it_it_morphit.txt) is one option. Word validity can differ from Lexulous.
- **Wordfeud.** Choose **Wordfeud** as the **Board layout**, then select **French** to use the French tile counts and letter values. Tilemaxx prefers an installed list named `Wordfeud French` and can use Grammalecte as a fallback. Word validity depends on the list you choose.
- **CSW24, NWL, and other lists.** Use **Word lists → Import word list** with a text file you have permission to use, with one word per line. Tilemaxx accepts words from 2 to 25 letters and removes duplicates.
- **Words With Friends.** The layout is available as a preset. The bundled ENABLE list differs from the current Words With Friends lexicon.

Imported lists are available to every profile on the server. To remove one, use its trash button in **Word lists**. If a saved game uses that list, choose a different list in the game first. See [THIRD_PARTY.md](THIRD_PARTY.md) for sources and licenses.

## Import definition files

Download the definition exports manually and place them in `data/definitions/` in the checkout whose data you want to update. Use these filenames so the importer can identify the language of the word and of its definitions.

| File | Definitions | Source |
| --- | --- | --- |
| `fr.jsonl.gz` | French words, French definitions | [French Wiktionnaire export](https://kaikki.org/frwiktionary/rawdata.html) |
| `fr-en.jsonl.gz` | French words, English glosses | [French entries from English Wiktionary](https://kaikki.org/dictionary/French/) |
| `da-en.jsonl.gz`, `de-en.jsonl.gz`, `nl-en.jsonl.gz`, `sv-en.jsonl.gz` | Danish, German, Dutch, and Swedish words with English glosses | [English Wiktionary exports via Kaikki](https://kaikki.org/dictionary/) |
| `nb-en.jsonl.gz`, `nn-en.jsonl.gz` | Norwegian Bokmål and Nynorsk words with English glosses | [English Wiktionary exports via Kaikki](https://kaikki.org/dictionary/) |
| `sv-people-en.jsonl.gz` | Additional Swedish words with English equivalents | [KTH’s People’s Dictionary](https://ordbok.nada.kth.se/folkets/om.en.html), converted to Wiktextract JSON Lines |
| `en.jsonl.gz` | English words, English definitions | [English entries from English Wiktionary](https://kaikki.org/dictionary/English/) |
| `en.tsv` | English words, English definitions | User-supplied [CrowdsourcedDefs CSW24 TSV](https://github.com/jvc56/CrowdsourcedDefs/tree/main/editions/2) |

Wiktionary inputs use Wiktextract JSON Lines, and can also be supplied uncompressed with the `.jsonl` extension. Keep one file per source. The TSV uses one word and one definition per row. Keep all inputs and the generated database in the ignored data directory.

Run the importer from the checkout after installing dependencies.

```sh
npm run import:definitions
```

On a Docker Compose installation, put the same files in the host's mounted `data/definitions/` directory and run the bundled importer inside the current container.

```sh
docker compose exec -T tilemaxx node dist-server/import-definitions.js
```

The command finds the installed exports and builds `data/definitions/definitions.sqlite`. Rerun it after replacing an export. It skips unchanged sources and keeps each previous index usable if its replacement fails. Wait for files to finish copying before running it. Set `DATA_DIR` if the checkout uses a different data directory. The index preserves accented spellings, links Wiktionary entries to their sources, and keeps these definition sources independent of the word lists used to validate plays.

Run `npm run compact:definitions` to rebuild an existing definition database from the definitions and inflection links already stored there. On Docker Compose, run:

```sh
docker compose exec -T tilemaxx node dist-server/compact-definitions.js
```

The command uses the installed `definitions.sqlite` and prints its size before and after compaction. Tilemaxx can keep serving lookups while the command runs.

On desktop, hover over a word in **Possible moves** for half a second, or right-click a placed tile to see the words that cross it. Tilemaxx reads the installed index automatically and shows English glosses for installed sources. Scrabble and Wordfeud share sources for the same language. Bokmål and Nynorsk use separate sources.

## Programmatic access

Use the authenticated [Tilemaxx HTTP API](docs/api.md) to manage games, run
analysis, and import screenshots from scripts. The setup guide covers API
tokens, browser sign-in, and Compose configuration.

## Deploy with Docker Compose

On a host with Git and Docker Compose, run these commands from the folder where you keep your Compose projects.

```sh
# Replace REPOSITORY_URL with the HTTPS URL from the Code menu.
git clone "REPOSITORY_URL" tilemaxx
cd tilemaxx
cp compose.prebuilt.yaml compose.yaml
mkdir -p data
sudo chown 1000:1000 data
```

Uncomment `build: .` in your local `compose.yaml`, then run:

```sh
docker compose up -d --build
```

Open `http://YOUR-HOST-IP:4173` from a device on the same network. If your host uses standalone Compose, substitute `docker-compose` for `docker compose`.

- **Settings.** Set `TILEMAXX_PORT` in a local `.env` file to change the host port. Set `TILEMAXX_CONTAINER_NAME` to override the default container name `tilemaxx` when running multiple instances. To rename an existing `tilemaxx-1` container, set `TILEMAXX_CONTAINER_NAME=tilemaxx` in the deployment folder’s `.env` and run `docker compose up -d`.
- **Storage.** Compose mounts `./data` at `/app/data`. It contains the SQLite database (`tilewise.sqlite`), imported word lists, and any screenshot examples you explicitly save. The container runs as UID/GID `1000:1000` and needs write access to these files. Git and the Docker build context exclude `data/`.
- **Analysis threads.** `TILEMAXX_ANALYSIS_THREADS` caps server API computation threads, including the coordinating thread. The default is 10. Set it to 1 for serial analysis. The Compose template passes the value through from `.env`. An existing Compose file can set it under the service’s `environment`.
- **Analysis cache.** Fresh server workers share dictionary and profile indexes held in memory. The first analysis builds the indexes it needs. Changes to a word list or study vocabulary refresh the affected indexes.
- **Prebuilt image.** If you already have an image, leave `build: .` commented out, set `image:` to the tag you loaded, and run `docker compose up -d`.

### Update from GitHub

For a checkout-based install with `build: .` enabled, run from the deployment checkout:

```sh
./update.sh
docker compose ps
```

The script fast-forwards the checkout and rebuilds using your local `compose.yaml`. It supports both `docker compose` and standalone `docker-compose`. Your settings and bind-mounted `data/` stay in place.

#### Schedule updates with DSM Task Scheduler

Run `./update.sh` once on the NAS to deploy the current checkout and get the scheduled updater. In **Control Panel → Task Scheduler → Create → Scheduled Task → User-defined script**, set your preferred interval and run this command with the absolute path to your Tilemaxx checkout:

```sh
/bin/bash "/path/to/tilemaxx/update-if-changed-DSM.sh"
```

Use the NAS account that can pull from GitHub and run Docker. Select **Run** once in Task Scheduler to confirm that account can find Git and Docker and access the checkout. In **Task Settings**, enable **Send run details by email** and **Send run details only when the script terminates abnormally**. The script exits with `0` when there is nothing to deploy and reserves `10` for a successful deployment. The email output identifies the deployed revision. Failed runs also send an email with the error output and a different nonzero status. If a command fails with `10`, the script reports it as `1`.

The scheduled script mirrors the checkout’s upstream branch, including force-pushes and rollbacks. Keep the deployment branch free of local commits. The script moves the branch to the upstream revision and stops if that would overwrite local edits to tracked files or change a deployment file tracked by Git. Keep `compose.yaml`, `.env`, and `data/` local as described above.

The scheduled script skips Docker entirely when the checkout is current. If the checkout moves to a different revision and Compose fails, the next run retries that deployment. A lock prevents overlapping updates. If an interrupted update leaves `.git/tilemaxx-update.lock` behind, remove that empty directory only after confirming no update is running. Use `./update.sh` when you want to rebuild manually, including after editing your local Compose settings.

<details>
<summary>Preserve a Compose file from an older checkout</summary>

If `git ls-files compose.yaml` still shows the file, back it up before the pull that removes it from Git:

```sh
compose_backup=$(mktemp ./compose.yaml.backup.XXXXXX) &&
  cp compose.yaml "$compose_backup" &&
  git restore --source=HEAD --staged --worktree -- compose.yaml &&
  git pull --ff-only &&
  mv "$compose_backup" compose.yaml
```

Then run `./update.sh`. If the pull fails, your settings are in `compose.yaml.backup.*`. If you already pulled and the file is gone, copy `compose.prebuilt.yaml` to `compose.yaml` and enable `build: .`.

</details>

### Back up or move your games

Stop Tilemaxx and copy its entire data directory. To restore or move to another host, copy the backup into an empty data directory before starting Tilemaxx. For Docker, run `sudo chown -R 1000:1000 data` from the destination checkout. If moving a Compose install, bring along the local `.env` and any settings in `compose.yaml`. Reconnect your devices to the new server address.

Before upgrading an existing installation to 0.3.46, make a stopped backup of the data directory. On startup, database version 7 makes recorded moves independently reviewable and clears the old undo and redo stacks in archived games in one transaction. Active games keep their editing history. Reverting the app version alone cannot recover discarded undo steps. SQLite can reuse the freed pages. To shrink the file on disk, stop Tilemaxx after the upgrade and run `sqlite3 /path/to/data/tilewise.sqlite 'VACUUM;'`.

<details>
<summary>Export data from the older <code>tilewise-data</code> Docker volume</summary>

From the old project folder, with an empty `./data` directory:

```sh
mkdir -p data
docker compose stop tilewise
docker cp "$(docker compose ps -a -q tilewise):/app/data/." ./data/
sudo chown -R 1000:1000 data
```

Bring down the old project and use the exported `data/` with the new checkout.

</details>

## Development

```sh
npm run verify       # tests, TypeScript, and production build (also run in CI)
npm run test:unit    # solver, persistence, sync, and OCR
npm run test:ui      # React interaction tests
npm run benchmark   # local solver and analysis timings
```

- [`shared/`](shared/) holds the game rules, scoring, solver, and analysis.
- [`src/`](src/) contains the React interface, local drafts, and browser workers.
- [`server/`](server/) provides the HTTP API and SQLite persistence.

<details>
<summary>Search limits and saving behavior</summary>

Search runs in a browser worker. It stops at two million traversal steps, 150,000 results, or a two-second traversal budget checked periodically. The app reports when a limit is reached and discards partial results. Changing the board, rack, or dictionary cancels the active search.

Browser drafts save immediately, and server writes are debounced by 300 ms. Edits to existing games sync when the server is reachable again. The server assigns new game IDs and uses a separate request token to recognize a retried creation. Concurrent changes on another device remain explicit conflicts. The `tilewise:` storage keys and `tilewise.sqlite` filename are kept for compatibility with existing saves.

Open Tilemaxx while connected and wait for the offline status above the saved-changes status. Tilemaxx downloads active games across profiles, starting with the open game and then the newest games, up to 25 MiB of game data on this device. The status shows how many games are ready. Archived games stay on the server. Open a downloaded game to play or analyze it offline. Drafts are stored separately and sync when Tilemaxx is reachable again.

Tilemaxx stores the downloaded games and their shared word lists in IndexedDB. It also caches the production app, workers, HEIC decoder, and both screenshot OCR engines. Clearing Tilemaxx's site data removes these local copies.

**Offline reopening requires HTTPS** (or localhost during development). Browsers do not allow service workers on plain `http://NAS-IP` addresses. On HTTP, drafts and dictionaries can still be retained, but reloading the page or starting a tool whose scripts are no longer cached may require the server. For full offline use from a phone, serve Tilemaxx through a trusted HTTPS reverse proxy and use that same address consistently. HTTP and HTTPS have separate browser storage, so sync pending edits before switching addresses. The app reports incomplete downloads or unsupported offline reopening under **Offline setup**.

The first visit still requires the server. Creating, duplicating, or archiving and starting a new game requires a server connection. New profiles, word-list imports, custom template management, deletion, and saving corrected screenshot examples also require a connection. App updates download in the background. Automatic updates activate when the app is idle and only one Tilemaxx tab/window is open; otherwise close the other tabs or close all Tilemaxx windows and reopen. Unchanged OCR assets are reused across updates. Offline asset caching is enabled in production builds, not the Vite development server.

</details>

[License](LICENSE) · [Third-party credits](THIRD_PARTY.md)
