/** An open ring around (100, 100). The gap faces the top right, like the logo's. */
export function ringPath(radius: number) {
  const point = (angle: number) =>
    `${(100 + radius * Math.cos(angle)).toFixed(2)} ${(100 + radius * Math.sin(angle)).toFixed(2)}`;
  return `M${point(-Math.PI / 4 + 0.44)}A${radius} ${radius} 0 1 1 ${point(-Math.PI / 4 - 0.44)}`;
}
