# Vector Studio

Folder `vector-studio`, id `local.vector-studio`.

A vector-art workflow for CadCraft layout tabs (model space works too).

## Plan, by value to a designer (implemented in this order)

1. Editable Bezier paths that are native CadCraft splines, with fill and stroke.
2. Pen tool and shape tools.
3. Direct selection; add, delete and convert anchor points.
4. Colours, gradients, opacity, swatches.
5. Unite, minus front, intersect, exclude.
6. Arrange, align, distribute, group.
7. Artboard from presets.
8. SVG import and export.

A basic single-line text tool (`VSTEXT`, CadCraft text) is included. Later: live type tools, clipping masks, blend modes, outline stroke, divide and trim, live shapes, multi-stop gradients.

## How an object is stored

One native spline per sub-path (the stroke; its control points are the anchors and handles) and one solid hatch
(the fill), tied by a CadCraft group. Without the add-on they stay ordinary splines and hatches.

## Commands

VSPEN VSRECT VSELLIPSE VSPOLYGON VSSTAR VSCONVERT VSDIRECT VSSELECT VSTEXT VSADDANCHOR VSDELANCHOR VSCONVERTANCHOR VSFILL VSSTROKE
VSGRADIENT VSOPACITY VSSWATCH VSUNITE VSMINUSFRONT VSINTERSECT VSEXCLUDE VSARRANGE VSALIGN VSDISTRIBUTE VSGROUP
VSUNGROUP VSARTBOARD, plus SVG in IMPORT and EXPORT.

## Develop

`node tools/addon-test.mjs`, then `node tools/addon-pack.mjs`. Checked headlessly (`tools/addon-test.mjs`) and tried in CadCraft 0.14.2 in the browser on a paper layout: side-panel tools, click inside a fill to select, text, align, distribute, group, arrange, gradient, anchor commands and SVG import. See listing/limits.md.

The side panel holds a grouped icon grid; the button of the running command is highlighted.
Clean-room: no code, names or artwork from other products.
