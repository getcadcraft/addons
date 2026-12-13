Shapes are cubic Bezier paths. CadCraft add-on objects cannot draw splines, so curves are shown as short straight pieces while the object keeps the curve data.

Weld, trim, intersect and subtraction cut edges where they cross, keep the pieces that bound the result and join pieces of the same curve back together. Contours offset a flattened outline, so their result is made of straight pieces. Gradients are drawn as flat bands. SVG files are read and written by the add-on's own code.
