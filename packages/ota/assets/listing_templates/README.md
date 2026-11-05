# Runtime hotel template assets

Three styles (`business`, `couple`, `fashion`) are rendered from the PNG layers
and manifests in this directory. The original reference images are visual
guides only; production does not read them. Each style keeps its source hero
background as `hero-background-source.png` so the layers can be rebuilt with
`python scripts/build_listing_assets_v5.py` from `backend/`.

The canvas is 1000px wide. Hero heights are 760/800/780px for
business/couple/fashion. The optional overview gallery adds 210/225/215px
directly under the hero; its 1–3 images remain small and equal-sized in the
same overview block. Uploaded hero photos blend over the existing style
background. Without an uploaded hero photo, that background remains visible.
Only the hero uses photo blending.

Each style has six chapter backgrounds and 0/1/2/3-photo variants. Chapter
photos are placed normally into explicit windows, then the matching transparent
PNG and dynamic copy are composited. Three-photo variants pair a main image
with two supporting images and alternate their arrangement. Text-only variants
are shorter, with no empty photo area. Empty chapters are omitted; the footer
is always rendered.

See `DESIGN_SPEC_V2.md` at the repository root for the current height budget
and output rules.
