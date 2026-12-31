# GitHub repository metadata (to apply by the maintainer)

Nothing in this file is applied automatically. These are the proposed values
for the "About" box of `tokyn-studio/editkraft`.

## Description (≤ 120 characters)

```
Client editing for Next.js sites that live in Git: click text or images in a preview, every save becomes a commit.
```

(114 characters.) Shorter alternative, 82 characters:

```
Let clients edit text and images of a Next.js site – every change is a Git commit.
```

## Website

```
https://editkraft.com
```

The current value, `https://editkraft-example.vercel.app`, returns 404 and
should be replaced.

## Topics

```
nextjs
react
cms
visual-editing
inline-editing
client-editing
git-based-cms
headless-cms
website-editor
vercel
app-router
turbopack
typescript
supabase
ai-generated-websites
```

`supabase` covers classic mode and can be dropped once classic mode is no
longer promoted. GitHub allows up to 20 topics.

## Apply with the GitHub CLI

```bash
gh repo edit tokyn-studio/editkraft \
  --description "Client editing for Next.js sites that live in Git: click text or images in a preview, every save becomes a commit." \
  --homepage "https://editkraft.com" \
  --add-topic nextjs,react,cms,visual-editing,inline-editing,client-editing,git-based-cms,headless-cms,website-editor,vercel,app-router,turbopack,typescript,supabase,ai-generated-websites
```

## Also worth doing in the repository settings

- "Releases" / "Packages" in the About box: keep Releases, hide Packages and
  Deployments if they are empty.
- Social preview image (Settings → General): the default card shows only the
  repository name.
- Pin the repository on the organisation profile.
