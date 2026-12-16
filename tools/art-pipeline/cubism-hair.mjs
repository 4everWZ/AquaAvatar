// Each group owns one destination. The three pendulums share the source
// contract but differ in how much head and body movement they pick up.
const strands = [
  { id: 'HairFront', name: 'Front hair', yaw: 78, body: 22, roll: 16, radius: 5, mobility: 0.78, delay: 0.72, acceleration: 1.35, scale: 1.65 },
  { id: 'HairBack', name: 'Back hair', yaw: 55, body: 45, roll: 18, radius: 8, mobility: 0.84, delay: 0.90, acceleration: 0.90, scale: 1.85 },
  { id: 'Ahoge', name: 'Ahoge', yaw: 90, body: 10, roll: 14, radius: 4, mobility: 0.82, delay: 0.82, acceleration: 2.10, scale: 1.80 },
];

function input(id, weight, type) {
  return { Source: { Target: 'Parameter', Id: id }, Weight: weight, Type: type, Reflect: true };
}

function range(maximum) {
  return { Minimum: -maximum, Default: 0, Maximum: maximum };
}

// Yaw and body X drive the root right for a positive input. Roll drives the
// gravity-relative swing right for a positive (screen-left) tilt. Cubism's
// signed segment angle decreases to the right, so reflect the angle output.
export function hairPhysics() {
  const PhysicsSettings = strands.map(({ id, yaw, body, roll, radius, mobility, delay, acceleration, scale }) => ({
    Id: id,
    Input: [
      input('ParamAngleX', yaw, 'X'),
      input('ParamAngleZ', 100, 'Angle'),
      input('ParamBodyAngleX', body, 'X'),
    ],
    Output: [{
      Destination: { Target: 'Parameter', Id: `Param${id}` },
      VertexIndex: 1,
      Scale: scale,
      Weight: 100,
      Type: 'Angle',
      Reflect: true,
    }],
    Vertices: [
      { Position: { X: 0, Y: 0 }, Mobility: 1, Delay: 1, Acceleration: 1, Radius: 0 },
      { Position: { X: 0, Y: radius }, Mobility: mobility, Delay: delay, Acceleration: acceleration, Radius: radius },
    ],
    Normalization: { Position: range(2.45), Angle: range(roll) },
  }));

  return {
    Version: 3,
    Meta: {
      PhysicsSettingCount: PhysicsSettings.length,
      TotalInputCount: PhysicsSettings.reduce((count, setting) => count + setting.Input.length, 0),
      TotalOutputCount: PhysicsSettings.reduce((count, setting) => count + setting.Output.length, 0),
      VertexCount: PhysicsSettings.reduce((count, setting) => count + setting.Vertices.length, 0),
      EffectiveForces: { Gravity: { X: 0, Y: -1 }, Wind: { X: 0, Y: 0 } },
      PhysicsDictionary: strands.map(({ id, name }) => ({ Id: id, Name: name })),
    },
    PhysicsSettings,
  };
}
