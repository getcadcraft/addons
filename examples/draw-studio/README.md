# Draw Studio (local.draw-studio)

A vector drawing workflow for CadCraft paper space (layout tabs). All commands start with `DS`.

## Plan, ranked by value to a designer

1. Shapes as editable objects with fill and outline (rectangle, ellipse, polygon, star).
2. Node editing: drag nodes and control handles, add, delete, cusp / smooth / symmetrical, line / curve, break, close.
3. Bezier and freehand drawing.
4. Colour palette strip (left click fill, right click outline), gradient fill, transparency, outline width.
5. Shaping: weld, trim, intersect, front minus back, combine, break apart.
6. SVG import and export.
7. Clip to frame and extract.
8. Contour and blend.
9. Page setup, page frame, step and repeat.
10. Object manager, property bar, convert to curves.

## How the workflow differs from an outline-and-anchor editor

- The object picked last is the target of weld, trim and intersect, and gives the result its look.
- Left click on a swatch fills, right click sets the outline.
- New shapes get no fill and a black hairline outline.
- Side panels: property bar (X, Y, width, height, rotation, outline width) and object manager.

## What works

- Shapes with fill, outline width and colour, transparency; linear and radial gradients (flat bands).
- Rectangle (rounded), ellipse, polygon, star, page frame, Bezier, freehand, single-line text (`DSTEXT`).
- A grouped icon grid in the side panel; `DSPICK` selects a shape by a click inside its fill.
- Node editing by grips and DSSHAPE; convert lines, polylines, circles, arcs and full ellipses to curves.
- Weld, trim, intersect, front minus back (curves stay curves), combine, break apart.
- Clip to frame and extract, contour, blend, step and repeat, page size, SVG import and export.

Checked by `node tools/addon-test.mjs` (geometry and commands against the stand-in). The commands, grips, SVG round trip and DXF R12 / 2000 round trips were also run once in Node against the engine of CadCraft 0.14.2. Tried in CadCraft 0.14.2 in the browser on a paper layout: panels, shaping, clip, contour, blend, gradient and SVG import (see listing/limits.md). The Properties section has not been tried.

## Missing

- Artistic and paragraph text, text on a path, converting text to curves.
- Live effects: contour and blend make ordinary shapes. Also no envelope, perspective, extrude, drop shadow, distort, lens.
- Knife, eraser, smear, simplify, shape builder; dashed outlines, arrowheads, caps and corners; pattern and mesh fills; node alignment and multi-node selection.
- Interactive fill handles, dragging a swatch onto an object, groups in the object manager, layers in the object manager.
- Bitmaps, CDR files.

## API limits met

- CadCraft picks a block reference (every Draw Studio shape) by its drawn lines only, and add-ons cannot change that: a plain click inside a fill selects nothing, hence `DSPICK`.
- No double-click hook: double-clicking a shape opens CadCraft's block editor instead of node editing. Changes made there are redrawn over when the shape changes.
- An add-on object draws lines, arcs, polylines, ellipses, hatches, text and inserts only: no splines, so curves are drawn as short straight pieces.
- A hatch inside an object cannot carry gradient data, so gradients are drawn as bands (SVG export writes real gradients).
- Clipped contents have solid fills only inside the frame (a gradient becomes its first colour); they cannot be edited in place.
- Fill and outline are one object: no separate outline position, miter or cap settings. Wide outlines are wide polylines.
- No pointer drag events for add-ons: Bezier takes two clicks per node, freehand is click, move, click.
- No dockable bar outside the side panels: the palette and property bar are panel sections.
- One object holds at most 12,000 characters of data: very detailed imports or long freehand strokes are refused.
- DXF R12 keeps the shape data but writes outlines only; fills come back when a shape is next edited.
