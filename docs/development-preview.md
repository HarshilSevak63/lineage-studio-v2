# Development preview

The [live Codex preview](https://harshilsevak63.github.io/lineage-studio-v2-preview/) updates after pushes to `codex/graphite-ember`. The [refresh workflow](../.github/workflows/refresh-codex-preview.yml) records the pushed SHA in the preview repository using the `codex-preview` environment. The preview repository then tests the latest branch tip and deploys it through Pages. Check [the deployed revision](https://harshilsevak63.github.io/lineage-studio-v2-preview/preview-revision.txt) to verify a push. Keep the preview repository's Pages source set to **GitHub Actions** while this workflow is active.

## Optional development branch deployment

[Deploy development preview](../.github/workflows/development-preview.yml) builds the app from `development` in [lineage-studio-v2](https://github.com/HarshilSevak63/lineage-studio-v2). It runs type checking, unit tests and the production build before publishing only the generated static files to a separate repository. The existing `main` deployment stays independent.

The steps below switch the site to branch publishing. Use a separate target repository if you need both sites concurrently.

### One-time setup

1. Verify access to [lineage-studio-v2-preview](https://github.com/HarshilSevak63/lineage-studio-v2-preview). If it is empty, initialize it with a README on its default branch. Create a branch named `gh-pages` from that branch. Reserve `gh-pages` exclusively for generated files. Each deployment replaces its contents, including any README.
2. In the **preview** repository, open **Settings → Pages**. Choose **Deploy from a branch**, then **gh-pages** and **/ (root)**. Save. The expected URL is [the development preview](https://harshilsevak63.github.io/lineage-studio-v2-preview/). The site may be public even if repository access is restricted.
3. Create a fine-grained GitHub personal access token with access only to the preview repository. Give it **Contents → Read and write**. The account needs permission to publish the site. Set an expiration and rotate the token before it expires.
4. In the **source** repository, add the token as the Actions secret `PREVIEW_DEPLOY_TOKEN` under **Settings → Secrets and variables → Actions**. Keep the value out of source files and logs.
5. Merge the workflow into `development`. Each push to that branch builds its triggering commit. A manual run always checks out `development` and becomes available in the Actions UI once the workflow is on the default branch.

## Verification

Check **Deploy development preview** in the source repository, then the Pages build in the preview repository. Confirm that the preview branch commit names the tested source revision and the app loads at the preview URL. If the bundle is unchanged, the workflow skips the commit. A missing secret, missing target branch or failed build stops publication.

The site serves the browser app only. The local database connector still requires a separately running bridge.

See GitHub's [Pages publishing settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) and [manual workflow triggers](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch).
