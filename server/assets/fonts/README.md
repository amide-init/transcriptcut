# Caption fonts

Open fonts bundled so burned-in captions look the same in the editor's
preview and in the export: the server passes this directory to ffmpeg's
`subtitles` filter (`fontsdir`) and serves the same files to the browser
(`GET /api/fonts/:file`, loaded by `client/src/globals.css`).

| Family     | Files                                   | Licence |
|------------|-----------------------------------------|---------|
| Poppins    | Poppins-Regular.ttf, Poppins-Bold.ttf   | SIL OFL 1.1, OFL-Poppins.txt |
| Anton      | Anton-Regular.ttf                       | SIL OFL 1.1, OFL-Anton.txt |
| Bebas Neue | BebasNeue-Regular.ttf                   | SIL OFL 1.1, OFL-BebasNeue.txt |
| Liberation Sans / Mono | LiberationSans-{Regular,Bold}.ttf, LiberationMono-{Regular,Bold}.ttf | SIL OFL 1.1, OFL-Liberation.txt |

Liberation is what the Docker image draws Arial, Helvetica and Courier New
with (metric-compatible stand-ins); the browser loads it under those names
too, so the preview doesn't use the Mac's own Arial or Helvetica.

Sources: https://github.com/google/fonts (`ofl/`); Liberation from Debian's fonts-liberation2 (https://github.com/liberationfonts). Adding a family here also
means adding it to `CAPTION_FONTS` / `CAPTION_FONT_INFO` in
`lib/captions/style.ts` (both copies) and an `@font-face` in `globals.css`.
