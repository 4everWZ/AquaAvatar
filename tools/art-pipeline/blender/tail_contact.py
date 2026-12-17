"""Planar tail drag for the two isolated Blender studies, in metres and seconds."""

from math import ceil, hypot, isfinite


class GroundDrag:
    """One supported mass for the paired flukes, tethered to a moving target.

    The rest pose defines the shape under gravity. Solve horizontal inertia,
    the spring and Coulomb friction only while the two lobes are supported.
    Velocity is ground-relative. Offset is relative to the moving target.
    """

    def __init__(self, mass=1., stiffness=128., damping=14., static=.36, kinetic=.26):
        params = (mass, stiffness, damping, static, kinetic)
        if not all(map(isfinite, params)) or mass <= 0 or stiffness <= 0 or damping < 0:
            raise ValueError("Expected a positive mass and stiffness and non-negative damping")
        if not 0 <= kinetic <= static:
            raise ValueError("Friction requires 0 <= kinetic <= static")
        self.mass, self.stiffness, self.damping = mass, stiffness, damping
        self.static, self.kinetic = static, kinetic
        self.offset = self.velocity = (0., 0.)
        self.sticking = True

    def step(self, target_velocity, dt, force=(0., 0.)):
        """Advance one interval under a given target velocity and optional external force."""
        tx, ty = target_velocity
        fx, fy = force
        if not all(map(isfinite, (tx, ty, fx, fy, dt))) or dt <= 0:
            raise ValueError("Use finite planar inputs and a positive time step")
        count = ceil(dt*240)
        h = dt/count
        x, y = self.offset
        vx, vy = self.velocity
        # Backward Euler for spring and damper, then project the impulse
        # onto the friction disk. This arrests slip without reversing it.
        k, c, m = self.stiffness, self.damping, self.mass
        drag = h*(c+h*k)
        for _ in range(count):
            px = m*vx + drag*tx + h*(fx-k*x)
            py = m*vy + drag*ty + h*(fy-k*y)
            impulse = hypot(px, py)
            normal = h*m*9.81
            if impulse <= (self.static if self.sticking else self.kinetic)*normal:
                vx = vy = 0.
                self.sticking = True
            else:
                scale = (1 - self.kinetic*normal/impulse)/(m+drag)
                vx, vy = px*scale, py*scale
                self.sticking = False
            x += h*(vx-tx)
            y += h*(vy-ty)
        self.velocity = vx, vy
        self.offset = x, y
        return self.offset


def mature_drag():
    """Shared tuning for the turn animation and the direct manipulation study."""
    return GroundDrag(mass=1.35, stiffness=160, damping=16)


def weights(z):
    """Mature rest-space bend and contact weights on one horizontal section.

    Every point in a level slice receives the same translation. The resulting
    shear preserves its area and height, keeping both lobes on the support.
    """
    def fade(upper, lower):
        u = max(0., min(1., (upper-z)/(upper-lower)))
        return u*u*(3-2*u)

    return fade(.582, .118), fade(.438, .102)


def look_back(end=75):
    """Intent follows the head turn. The supported lobes can stick or slip."""
    solver = mature_drag()
    prev = (0., 0.)

    def ease(start, stop):
        u = min(1., max(0., (frame-start)/(stop-start)))
        return u*u*(3-2*u)

    for frame in range(1, end+1):
        sweep = ease(10, 31) - .80*ease(42, 62)
        target = (.135*sweep, .016*ease(18, 33)-.012*ease(50, 66))
        velocity = tuple(30*(a-b) for a, b in zip(target, prev))
        lag = solver.step(velocity, 1/30)
        yield {"target": target, "lag": lag, "sticking": solver.sticking,
               "velocity": solver.velocity}
        prev = target
