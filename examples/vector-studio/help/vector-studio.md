---
title: Make vector art on a sheet
summary: Draw paths and shapes, colour them, combine them and exchange SVG files.
section: tasks
order: 10
keywords: vector, pen, path, anchor, gradient, svg, artboard
---

Open a layout tab. Draw with {{cmd:VSPEN}}, {{cmd:VSRECT}}, {{cmd:VSELLIPSE}}, {{cmd:VSPOLYGON}} or {{cmd:VSSTAR}}.

With the pen, click anchors one after another. S switches between corner and smooth anchors. H pulls a handle on
the last anchor. C closes the path and Enter ends it.

Click an object to select it whole. {{cmd:VSDIRECT}} selects only its path, so you can drag anchors and handles.

Colour with {{cmd:VSFILL}}, {{cmd:VSSTROKE}} and {{cmd:VSGRADIENT}}, or with the swatches in the side panel. Stroke
widths show when CadCraft's lineweight display is on.

{{cmd:VSUNITE}}, {{cmd:VSMINUSFRONT}}, {{cmd:VSINTERSECT}} and {{cmd:VSEXCLUDE}} combine shapes. Shapes must not cross
themselves.

SVG files come in with IMPORT and go out with EXPORT.
