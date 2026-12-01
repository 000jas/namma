# Namma Space

Namma Space is a web application for exploring a 3D indoor digital twin, saving points of interest, and finding walkable routes. The preloaded Namma Studio model represents a single ground floor with furnished rooms, doors, a central corridor, and a sealed archive.

## Local evaluation

Use Node.js 22.13 or newer.

```sh
npm ci
npm test
npm run build
npm start
```

Open http://localhost:8080 in a browser with WebGL 2.

1. Start at eye level in the corridor. Drag to look, scroll to zoom, and click open floor where the ring appears to move there. WASD, the arrow keys, and the on-screen controls also work. Select **Floor map** or **Overview** to orbit, pan, and zoom around the cutaway floor plan.
2. Search for **somewhere for coffee**, **Workspace**, or **Ground floor**. Select a result, or press Enter for the first match, to view its details and focus the camera.
3. In **Navigate**, choose **Reception Desk** and **Pantry**. The blue route uses the corridor and doorways. Select **Walk from start** to see the route at eye level. Use **Clear** to remove the path, or choose **Archive** to test an unreachable destination.
4. Select **Add location** and click visible open floor in either view. You can also use **Enter coordinates** with X and Z set to 0 for the center of the corridor. Save the location, then refresh to confirm it persists. The location is also available in search and in both route selectors.

Sample markers describe locations in the modeled studio. Each visitor’s additions are stored in the database and tied to that browser’s session cookie. Visitors in other browsers get the same sample studio and their own saved locations.

Namma Studio is a modeled single floor. The parent RoomSplat project’s demo capture depicts a different office and has no surveyed floor plan or transform into the studio’s coordinates. The prototype uses the authored studio geometry for interaction and routing.

## Production deployment

### Container

Build the image from this directory and give the service a persistent volume at `/app/data`. Terminate HTTPS at the hosting platform or reverse proxy and set `PUBLIC_ORIGIN` to the public HTTPS origin.

```sh
docker build -t namma-space .
docker run --rm -p 8080:8080 -v namma-data:/app/data namma-space
```

The service exposes `GET /api/health` for readiness checks. A Node host can also use `npm ci && npm run build` as the build command and `npm start` as the start command. Configure `DATABASE_PATH` on a persistent disk and run one service instance against that SQLite file. See [.env.example](.env.example) for supported variables.

### Sites Worker

The same build creates `dist/server/index.js` as a Worker entry point with the browser assets included. The Sites manifest declares the `DB` D1 binding. Apply the migration in `drizzle/` before serving traffic. Use the registered Sites source repository and deploy the packaged Worker through Sites. Set visitor access to public for an evaluation link. The application uses same-origin APIs and requires no API keys.

## Implementation

- **Model and movement** — Three.js draws a detailed interior and a cutaway overview. Door frames follow gaps in the stored walls. First-person movement and route validation use the same floor plan and obstacle footprints. Mouse placement raycasts the visible floor and rejects hits occluded by walls or furniture.
- **Navigation** — Server-side A* searches a 0.4 m grid with 0.24 m obstacle clearance. Collision checks cover entire edges. Walkable line-of-sight segments simplify the resulting route while preserving exact endpoints.
- **Search** — Ranking uses names, categories, rooms, floors, and descriptions. A small local Naive Bayes classifier ranks familiar natural-language intents, such as getting coffee or finding somewhere to study.
- **Spatial data** — The sample layout and POIs are seeded into SQLite or D1. Public sample POIs and browser-scoped saved POIs are queried through the API.
- **HTTP API** — `GET /api/space`, `GET /api/pois?q=&category=`, `POST /api/pois`, and `POST /api/routes`. POIs are floor anchors with meter coordinates `x`, `y`, and `z`. The floor stores the elevation once and the API derives `y` for every POI. Routes accept two POI IDs or two coordinate objects with `floor`, `x`, and `z` and report the floor elevation. An unreachable route returns HTTP 422.

## Upload and reconstruct an indoor space

Open **Captures** and enter a space name. Drop files or browse for JPG/JPEG and PNG photos or MP4/MOV walkthroughs. You can also attach a JPG/PNG floor plan as an alignment reference. Use overlapping views, move slowly, and keep the same phone lens and orientation throughout each capture. The limits are 25 MB per photo, 350 MB and three minutes per video, and 15 MB for a floor plan. A job accepts at most 120 media files, four videos, and 750 MB total. Use at least eight photos or a video long enough to extract at least eight frames.

Uploads report transferred bytes. Job status comes from the worker, which normalizes photos and samples video frames with FFmpeg, estimates camera poses with COLMAP, trains Gaussian splats, and exports a model and camera poses. A completed capture opens in the viewport. The **Captures** history persists in the same browser session. Unsubmitted uploads can be resumed while the page retains the original files. Failed or abandoned uploads can be removed from the history.

### Reconstruction host

Enable reconstruction on the **Node** service with an NVIDIA CUDA host. Install FFmpeg, install the parent RoomSplat checkout into a Python environment with a CUDA-capable pycolmap build, and provision the compatible Graphdeco Gaussian Splatting repo and its CUDA extensions as described in the parent README. Set `NAMMA_RECONSTRUCTION=1`, `NAMMA_RECONSTRUCTION_PYTHON`, `ROOMSPLAT_GS_DIR`, and optionally `NAMMA_TRAIN_PYTHON` and `NAMMA_GS_ITERATIONS`. The worker serializes jobs and marks interrupted work as failed on restart. Allow long uploads and requests up to 350 MB per file at the HTTPS reverse proxy and configure `PUBLIC_ORIGIN`. Run decoder and CUDA dependencies under an unprivileged service account.

Keep `NAMMA_CAPTURE_PATH` on a private persistent volume along with the SQLite database. Input files, floor plans, and models are scoped to the creating browser session. Model and reference downloads are same-origin and use private, non-cacheable responses. Capacity is capped at 20 stored jobs on a single Node instance. The Sites Worker and the stock CPU container retain the sample experience. The stock container needs the reconstruction runtime provisioned before enabling uploads.

### Connect POIs and navigation to a capture

A Gaussian splat describes appearance in arbitrary reconstruction coordinates. Supply a measured collision layout and metric transform through **Import navigation layout** to enable the existing POI search and obstacle-aware routing for the capture. The optional floor plan image and exported camera coordinates are available for reference. The dialog shows the JSON format. The transform maps each source point to metric world coordinates by uniform scale, then an XYZW quaternion rotation, then translation. The calibrated floor is Y-up at Y = 0. The bounds represent the floor rectangle, and walls and furniture are axis-aligned footprints in that coordinate system. Use the actual openings, room names, and measured obstacle dimensions. Each capture has its own locations and routes.

### Vercel and low-volume Colab Enterprise jobs

Set the Vercel project root to `namma-space`. The default public scene uses the office capture already distributed with RoomSplat. The studio link opens the authored navigable floor. For private cloud jobs, configure a private Google Cloud Storage bucket with CORS for the production origin (GET, HEAD and POST), a service identity with signed object access, Vertex AI notebook execution permissions, and permission to act as the execution identity. Configure the following server-side Vercel variables:

- `NAMMA_GCS_BUCKET` and `GOOGLE_SERVICE_ACCOUNT_JSON` for private storage and signed upload policies.
- `COLAB_RUNTIME_TEMPLATE` as the full GPU template resource name and `COLAB_SERVICE_ACCOUNT` as its execution identity. Provide internet access for cloning the repository. Provision the runtime with FFmpeg, CUDA PyTorch, CUDA pycolmap, the Python dependencies from RoomSplat, and the Graphdeco trainer and compiled extensions. Set `ROOMSPLAT_GS_DIR` in the runtime.
- `NAMMA_SOURCE_COMMIT` as a full pushed Git commit containing the worker, or use the Vercel Git commit environment on a Git-connected deployment. Set `NAMMA_RECONSTRUCTION=1` to enable submission.

Use a dedicated private bucket for this service. Anonymous uploads use size-bound signed policies and the trainer reads the verified object generations. The global quota admits one distinct submission per UTC day. Each execution requests a runtime on demand with a one-hour execution timeout. Google Cloud provisioning, storage, networking, and GPU pricing apply separately. The worker exports a splat and camera poses. Import an aligned metric layout before using a custom capture for navigation.

### Regular Google Colab

Open **Captures → Open training notebook** and select a GPU runtime in Colab. Run the notebook cells and upload your JPG/PNG photos or MP4/MOV videos when prompted. The notebook performs frame extraction, COLMAP reconstruction, and Gaussian Splatting training and downloads `scene.splat` and `cameras.json`. Import those two files in Captures, optionally with a floor plan reference. Training runs in the interactive Colab session and depends on GPU availability.

Imported models, layouts, and POIs are stored in IndexedDB on the current browser and origin. They survive refreshes, but clearing site data removes them. Keep the model downloads as backups. Import a measured layout through **Import navigation layout** to enable POI placement, search, and obstacle-aware routing. The existing metric transform and collision layout format applies. Cloud captures and browser imports can coexist. Browser imports require no Google Cloud credentials.
