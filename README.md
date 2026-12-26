# tzeentchnet.github.io

Portfolio site for my public projects: recomps and native ports, Blender add-ons, Unreal Engine plugins and modding tools.

It is plain HTML, CSS and JavaScript with no build step. The page renders from `data/projects.json`.

## Update the project list

Needs Python with Pillow and a signed-in [GitHub CLI](https://cli.github.com/). This makes no Claude API calls.

```
python tools/build_data.py            # stars, dates, releases
python tools/build_data.py --images   # also refresh screenshots from the READMEs
```

To add, move or feature a project, edit `tools/catalog.json`. Titles, blurbs and tags are in `tools/copy.json`. The script lists public repositories that are not in the catalog yet.

## Preview

```
python -m http.server 8123
```

## Regenerate with the Claude API

`tools/generate.py` wrote the text and the site from `tools/brief.md`. It is optional and spends Claude Console credits. It needs `pip install anthropic` and credentials: `ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart`

Design inspired by [zicore.dev](https://zicore.dev/).
