// Browser counterpart of tail_contact.GroundDrag. The generator checks this exact source.
class GroundDrag {
  constructor({ mass, stiffness, damping, static: atRest, kinetic }) {
    this.mass = mass
    this.stiffness = stiffness
    this.damping = damping
    this.static = atRest
    this.kinetic = kinetic
    this.offset = [0, 0]
    this.velocity = [0, 0]
    this.sticking = true
  }

  step([tx, ty], dt, [fx, fy] = [0, 0]) {
    if (![tx, ty, fx, fy, dt].every(Number.isFinite) || dt <= 0) {
      throw new RangeError('Expected finite planar inputs and a positive time step')
    }
    const steps = Math.ceil(dt * 240)
    const h = dt / steps
    const { mass: m, stiffness: k, damping: c } = this
    const drag = h * (c + h * k)
    const normal = h * m * 9.81
    let [vx, vy] = this.velocity
    let [x, y] = this.offset
    for (let i = 0; i < steps; i++) {
      const px = m * vx + drag * tx + h * (fx - k * x)
      const py = m * vy + drag * ty + h * (fy - k * y)
      const impulse = Math.hypot(px, py)
      this.sticking = impulse <= normal * (this.sticking ? this.static : this.kinetic)
      if (this.sticking) {
        vx = vy = 0
      } else {
        const scale = (1 - this.kinetic * normal / impulse) / (m + drag)
        vx = px * scale
        vy = py * scale
      }
      x += h * (vx - tx)
      y += h * (vy - ty)
    }
    this.velocity = [vx, vy]
    this.offset = [x, y]
    return this.offset
  }
}
