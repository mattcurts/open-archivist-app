# Open Archivist

Photograph the pages of a book or document with a phone and get back one searchable PDF, from a
server you run yourself. Several people can add pages to the same book at once.

It is an Expo (React Native) app plus a FastAPI, Celery, Postgres and Redis server, deployed with
Docker Compose and reached over [Tailscale](https://tailscale.com/).

## Why

Digitising a shelf of books or a box of family papers is slow for one person, and the files are
often ones you would rather not hand to a cloud service. This keeps the scans on your own machine
and lets a few people share the work.

It deliberately writes no computer vision or OCR code. Edge detection and cropping come from the
document scanner built into the phone's platform (VisionKit on iOS, ML Kit on Android), and the
text layer comes from [OCRmyPDF](https://ocrmypdf.readthedocs.io/). The work here is in what sits
between them: getting pages from several phones on patchy networks onto one server, in a
consistent order, and turning them into a PDF.

## Features

- Shared "collections" (one per book): anyone on the network can create one or add pages to an
  open one. Marking it done locks it and starts assembly.
- Multi-page native scanning, with uploads queued in the background and retried.
- Manual page reordering before a collection is locked.
- A PDF with a searchable text layer, deskewed and auto-rotated, to download or share.
- No accounts. A self-chosen nickname records who created, scanned and closed what.

## Architecture

```mermaid
flowchart LR
    subgraph phone [Phone app]
        scanner[Native document scanner] --> queue[Persisted upload queue]
    end
    subgraph server [Docker Compose host]
        caddy[Caddy<br>TLS] --> api[FastAPI]
        api --> db[(Postgres)]
        api -- enqueue --> redis[(Redis)]
        redis --> worker[Celery worker<br>img2pdf + OCRmyPDF]
        worker --> db
        api --> files[(Shared volume<br>page images and PDFs)]
        worker --> files
    end
    queue -- HTTPS over Tailscale --> caddy
```

A collection moves `open` → `processing` → `done`, or to `error` with a reason if assembly fails.

| Endpoint | Purpose |
| --- | --- |
| `POST /collections` | Create a collection |
| `GET /collections?status=open` | List collections by status |
| `GET /collections/{id}` | Collection with its pages |
| `POST /collections/{id}/pages` | Upload one page image (JPEG or PNG, up to 25 MB) |
| `PATCH /collections/{id}/pages/order` | Reorder all pages |
| `POST /collections/{id}/done` | Lock and assemble |
| `GET /collections/{id}/pdf` | Download the PDF |

## Engineering notes

**Page sequencing.** Page numbers are assigned by the server. An upload takes a `SELECT … FOR
UPDATE` lock on the collection row, reads `max(sequence_number) + 1` and inserts, all in one
transaction, with a unique constraint on `(collection_id, sequence_number)` as a backstop.
Reordering and "mark done" take the same lock, so a page cannot slip into a collection after it has
been closed. Reordering writes negative numbers first and then the final ones, so that swapping two
pages never trips the unique constraint halfway through.
([`routers/collections.py`](server/app/routers/collections.py))

**Upload queue.** Captured pages are saved to a queue in AsyncStorage before anything is sent, so
scanning never waits on the network. One upload runs at a time, which keeps pages in scan order.
Each is tried three times, five seconds apart; pages that still fail are kept and reported on the
collection screen instead of disappearing. The queue resumes when the app next starts, and the app
will not let you mark a collection done while your own pages are still queued.
([`uploadQueue.ts`](app/src/uploads/uploadQueue.ts))

**PDF assembly.** The worker wraps the page images into a PDF with `img2pdf` (no re-encoding at
that step), then runs OCRmyPDF to deskew, fix rotation, optimise and add the text layer. Its
`clean` option only cleans the image that Tesseract reads, not the one you see. Output goes to a
temporary directory and is renamed into place, so the download endpoint never serves a half-written
file. If the job cannot be queued at all, the collection is reopened and the request returns 503.
([`tasks/assemble.py`](server/app/tasks/assemble.py))

**Upload validation.** The file type and extension come from the image bytes, not from anything the
client says, and each image is fully decoded on arrival. A truncated upload is rejected then,
rather than failing the whole book later.

## Security model

**There is no authentication.** Anyone who can reach the server can read every collection and PDF,
add or reorder pages, and close any open collection. Nicknames are labels, not identities. The
intended setup is a private tailnet shared only with people you trust; do not put it on the public
internet (including with Tailscale Funnel).

Caddy listens on all of the host's interfaces, so firewall it if the host sits on a network you do
not trust. See [docs/TAILSCALE.md](docs/TAILSCALE.md).

## Running the server

You need Docker with Compose. To try it on one machine, without Tailscale or TLS:

```sh
docker compose up --build api worker
curl http://localhost:8000/health    # {"status":"ok"}
```

This also starts Postgres and Redis, and applies database migrations. Port 8000 is bound to
`127.0.0.1` only.

To use it from phones, follow [docs/TAILSCALE.md](docs/TAILSCALE.md) to get a certificate into
`./certs`, then:

```sh
cp .env.example .env    # set TAILSCALE_HOSTNAME, and change POSTGRES_PASSWORD before first start
docker compose up -d --build
```

[docs/CONFIG.md](docs/CONFIG.md) lists every environment variable.

## Running the app

The scanner is a native module, so the app runs in its own development build, not Expo Go. You need
Node LTS and, for Android, the Android SDK with JDK 17; iOS needs macOS with Xcode.

```sh
cd app
npm ci
EXPO_PUBLIC_API_BASE_URL=https://<machine>.<tailnet>.ts.net npx expo run:android    # or run:ios
```

The server address is compiled into the JavaScript bundle and defaults to
`http://localhost:8000`, which on an Android emulator or a phone means the device itself. Scanning
on iOS needs a physical device, since the Simulator has no camera. `app/eas.json` also has
development profiles for cloud builds with EAS. `ios/` and `android/` are generated and not
committed.

## Developing and testing

Server tests need [uv](https://docs.astral.sh/uv/), Postgres and Redis. **The test suite drops all
tables in the database it is pointed at**, so give it a throwaway one:

```sh
docker run -d --rm --name oa-test-postgres -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=open_archivist -p 55432:5432 postgres:16
docker run -d --rm --name oa-test-redis -p 56379:6379 redis:7

cd server
export DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:55432/open_archivist
export SYNC_DATABASE_URL=postgresql+psycopg://postgres:postgres@localhost:55432/open_archivist
export CELERY_BROKER_URL=redis://localhost:56379/0
uv sync
uv run pytest
uv run ruff check .
uv run ruff format --check .

docker stop oa-test-postgres oa-test-redis
```

The tests that run real OCR are skipped unless `tesseract`, `unpaper` and `qpdf` are installed.

App checks:

```sh
cd app
npm ci
npm run lint
npx tsc --noEmit
npm test
npx expo export --platform android    # checks that the app bundles
```

To run the API outside Docker, start Postgres and Redis, then from `server/` run
`uv run alembic upgrade head` and `uv run uvicorn app.main:app --reload`. The worker is
`uv run celery -A app.celery_app worker --loglevel=info` and needs the OCR tools above. The code
does not read `.env` files; export any variable that differs from its default.

## Limitations

- OCR is English only (the worker image installs no other Tesseract languages).
- The app lists only open collections. Once you leave the screen that appears after "Mark done",
  you cannot get back to that PDF from the app; the API still serves it.
- Pages and collections cannot be deleted, and there are no page thumbnails.
- Uploads are delivered at least once: if the server's reply is lost, the retry adds a duplicate
  page.
- A page that fails all its retries has to be scanned again.
- "Mark done" cannot know about pages still queued on someone else's phone. Those are rejected and
  reported on that phone.
- If the worker is killed in the middle of a job, the collection stays in `processing`.

## Layout

```
app/      Expo client (screens, upload queue, API client)
server/   FastAPI API, Celery worker, migrations, Dockerfiles
docs/     Configuration and Tailscale setup
```

## License

[MIT](LICENSE)
