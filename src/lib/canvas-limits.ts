/**
 * Up to this many tables or symbols a canvas renders all of them. React Flow leaves out what is outside its own area, but
 * the canvas of an open file is also visible behind the file row and the top bar, where a small table would disappear.
 */
export const ALWAYS_RENDERED_NODES = 60;
