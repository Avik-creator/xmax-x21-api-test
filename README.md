# Xmax X2.1 API recording test

A minimal local Web SDK harness for Xmax X2.1 realtime character swapping. It opens the webcam, starts a realtime generation session with the bundled cow reference image, records the returned remote video track for 15 seconds with `MediaRecorder`, closes the session, and writes:

- `out/xmax-api-cow.webm` — the raw browser recording
- `out/xmax-api-report.json` — timing, state, uplink, downlink, and upload metrics

## Important key hygiene

Do not put a permanent Xmax `uk-` key in browser code or commit it. Use a temporary `tk-` key with a short expiry and small credit limit. The test used a 25-credit, single-session key and consumed 14 credits.

## Run

```bash
npm install
export XMAX_TEMPORARY_API_KEY='tk-your-temporary-key'
npm run dev
```

Open <http://127.0.0.1:5173>, allow camera access, and click **Start 15 second API test**. The session closes automatically after recording.

Alternatively, if you created a key through the REST API and saved the full creation response JSON, point the server at it:

```bash
export XMAX_TEMP_KEY_RESPONSE=/path/to/temp-key-response.json
npm run dev
```

The local Vite middleware only returns the temporary key to the browser. In a production app, create temporary keys on your backend using a permanent key that never ships to the client.
