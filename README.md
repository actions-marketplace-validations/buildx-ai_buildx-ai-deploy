# Deploy to BuildX-AI

Upload your built website to a BuildX-AI custom app and publish it, each time you push to GitHub.
Works with React, Vue, Next.js static exports, Vite, and plain HTML.

BuildX-AI is an app builder and host. This Action is not related to Docker Buildx.

You need three things:

| Input | What it is | Where to get it |
| --- | --- | --- |
| `folder` | The folder with your built website | Your build makes it: `dist`, `build` or `out` |
| `api-key` | Your BuildX-AI API key | **Edit Application → Deploy from GitHub → Create API key** |
| `app-id` | The ID of your custom app | **Edit Application → Deploy from GitHub → App ID** |

## Quick start

1. In your GitHub repository, open **Settings → Secrets and variables → Actions** and save your API key
   as a secret named `BUILDX_API_KEY`.
2. In your workflow file, add this step after the one that builds your site:

```yaml
      - uses: buildx-ai/buildx-ai-deploy@v1
        with:
          folder: dist
          api-key: ${{ secrets.BUILDX_API_KEY }}
          app-id: YOUR_APP_ID
```

3. Set `app-id` to your own app ID, and `folder` to the folder your build makes.
4. Commit and push. Each time the workflow runs, it updates your app. The **Actions** tab of your
   repository shows each deploy and whether it worked.

## Example of a full workflow

This is only an example, for a project that has no workflow yet. If you already have one, you don't need it.
Save it as `.github/workflows/buildx-deploy.yml`, and each push to `main` builds and deploys your site:

```yaml
name: Deploy to BuildX-AI

on:
  push:
    branches: [main]

permissions:
  contents: read

concurrency:
  group: buildx-deploy
  cancel-in-progress: false

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - run: npm run build

      - uses: buildx-ai/buildx-ai-deploy@v1
        with:
          folder: dist
          api-key: ${{ secrets.BUILDX_API_KEY }}
          app-id: YOUR_APP_ID
```

For a plain HTML site, remove the `setup-node` and `npm` steps and set `folder` to the folder that has your
`index.html`.

## Before the first deploy

- **The app needs an address.** Add a domain or turn on the preview link in **Manage Domains**.
  Without one, set `publish: false` to update only the draft.
- **The built folder needs an `index.html`**, and its files should be linked with relative paths. In
  Vite, set `base: './'`.
- **Each deploy replaces the app's files.** Files that are not in the new build are removed. Set
  `clean: false` to keep them.

## Inputs

| Input | Required | Default | What it does |
| --- | --- | --- | --- |
| `app-id` | Yes | | The ID of the BuildX-AI custom app. |
| `api-key` | Yes | | A BuildX-AI API key. Always pass it from a GitHub secret. |
| `folder` | Yes | | The built folder, such as `dist`, `build` or `out`. |
| `publish` | No | `true` | `true` puts the new version live. `false` updates only the draft. |
| `clean` | No | `true` | `true` removes the app's files that are not in this build. |

## Output

| Output | What it holds |
| --- | --- |
| `files` | How many files were uploaded. |

## Good to know

- **Keep the API key secret.** Never write it in the workflow file. To stop deploys, delete the key in BuildX-AI.
- **If a deploy fails before publishing, the live site stays as it was.**
- The Action saves a small `buildx-ai-deploy.json` file with your app. It holds the last deploy's status,
  time and any error message. Anyone with the app's ID can read it.

## Common problems

| Problem | What to do |
| --- | --- |
| `"api-key" is missing` | Check that the secret's name matches the one in the workflow file. Pull requests from forks don't get secrets. |
| Publishing fails because the app has no address | Add a domain or turn on the preview link in **Manage Domains**. |
| The page is blank | Use relative paths in your build, such as `base: './'` in Vite. |
