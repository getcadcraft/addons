Each sub-path is a cubic Bezier chain, stored as a spline whose control points are the anchors and handles. The fill is a solid hatch whose boundary approximates the curves with straight pieces.

Combining shapes cuts the curves where the shapes meet and joins the pieces to be kept, so the result stays made of curves. A shape's own outline must not cross itself. SVG files are read and written by the add-on's own code.
