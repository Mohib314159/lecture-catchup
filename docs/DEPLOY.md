# Deploy

The site is static (web/dist). The extension's built-in dashboard needs no hosting.

## Render (free)

1. Push the repo to GitHub.
2. Render dashboard: New, then Blueprint.
3. Connect your GitHub account and pick the repo (private repos work once Render is granted access).
4. Render reads `render.yaml`: it builds with `npm --prefix web run build` and publishes `web/dist` with a rewrite of `/*` to `/index.html`, Node 22.
5. Confirm the free plan and click Apply. The first build takes a few minutes.
6. Open the `*.onrender.com` URL and put it in the README.

Every push to the default branch redeploys. Pull request previews are off.

## Other free hosts

Cloudflare Pages: connect the repo, build command `npm --prefix core install && npm --prefix web install && npm --prefix web run build`, output directory `web/dist`, env `NODE_VERSION=22`.

Netlify: same build command, publish directory `web/dist`, add `/*  /index.html  200` to a `_redirects` file if needed (not required if the app uses no client routes).

GitHub Pages: needs a public repo (or a paid plan for private). Publish `web/dist` with an Actions workflow; the Vite base is `./`, so subpaths work.
