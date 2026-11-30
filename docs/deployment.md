# Running it for your lab

[← Back to the README](../README.md)

## Access control

The server is open by default, which is only appropriate on a trusted network.
Set `OT_PASSWORD` to require a shared-password login:

```bash
OT_PASSWORD='your-password' python server.py
```

Also set `OT_SESSION_SECRET` to a fixed random value in any persistent
deployment, otherwise sessions are invalidated on every restart. The server
speaks plain HTTP. Put it behind a reverse proxy with TLS if it is reachable
beyond a LAN.

Set `OT_ADMIN_PASSWORD` as well, to a different secret, to turn on the admin
CAD import ([Manufacturer CAD models](cad-models.md#or-from-the-browser-admin)).
Unset, the feature does not exist: its routes answer 404 and no button is
shown. Each browser is asked for it once; an import runs the converter in a
separate process with a time limit, and writes into `cad/` and `components/`
on the server.

`OT_PASSWORD` is one shared secret, not a user system: there are no accounts and
no per-project permissions. The name each browser gives is shown beside edits
but is taken as typed, so it is not an audit trail. Read [SECURITY.md](../SECURITY.md)
before deploying anywhere. **Do not expose this to the public internet.**

## Serving the built app

Build the frontend once with `npm run build` in `app/`. `python server.py` then
serves `app/dist/` on port 8000, so only the backend needs to run.
