use std::time::{Duration, Instant};
type Point = [f64; 3];
fn finite(p: Point) -> bool {
    p.iter().all(|v| v.is_finite())
}
fn sub(a: Point, b: Point) -> Point {
    std::array::from_fn(|i| a[i] - b[i])
}
fn len(p: Point) -> f64 {
    p.iter().map(|x| x * x).sum::<f64>().sqrt()
}
fn dot(a: Point, b: Point) -> f64 {
    (0..3).map(|i| a[i] * b[i]).sum()
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AirBall {
    pub lease: u64,
    pub revision: u64,
    pub center: Point,
    pub radius: f64,
    pub spent: bool,
    pub from: Option<Point>,
}
#[derive(Clone, Copy)]
pub struct Grant {
    pub life: u64,
    pub host_epoch: u64,
    pub anchor: [f64; 2],
    pub mature: bool,
    pub allowed: bool,
}
#[derive(Clone, Copy)]
pub struct Witness {
    pub lease: u64,
    pub revision: u64,
    pub point: Point,
    pub previous: Point,
    pub mesh: u32,
    pub primitive: u32,
    pub triangle: u32,
    pub clearance: f64,
}
struct Current {
    ball: AirBall,
    grant: Grant,
    opened: Instant,
    deadline: Instant,
}
#[derive(Default)]
pub struct AirBallLease {
    serial: u64,
    current: Option<Current>,
}
impl AirBallLease {
    pub fn cancel(&mut self) {
        self.current = None;
    }
    pub fn hold_for_poll(
        &mut self,
        life: u64,
        anchor: [f64; 2],
        mature: bool,
        allowed: bool,
        now: Instant,
    ) -> bool {
        let Some(c) = self.current.as_ref() else {
            return false;
        };
        let g = Grant {
            life,
            host_epoch: c.grant.host_epoch,
            anchor,
            mature,
            allowed,
        };
        self.inspect(g, now).is_some()
    }
    pub fn inspect(&mut self, g: Grant, now: Instant) -> Option<AirBall> {
        let valid = self.current.as_ref().is_some_and(|c| {
            g.allowed
                && g.life == c.grant.life
                && g.host_epoch == c.grant.host_epoch
                && g.mature == c.grant.mature
                && g.anchor.iter().all(|v| v.is_finite())
                && (g.anchor[0] - c.grant.anchor[0]).hypot(g.anchor[1] - c.grant.anchor[1]) <= 0.002
                && now >= c.opened
                && now <= c.deadline
        });
        if !valid {
            self.cancel();
        }
        self.current.as_ref().map(|c| c.ball)
    }
    // Explicit 3D virtual ball in the own stationary avatar's model frame, not the 2D floor toys.
    // Bounds are only authorization envelope; reachability and occlusion are measured by renderer.
    pub fn offer(
        &mut self,
        g: Grant,
        center: Point,
        radius: f64,
        now: Instant,
    ) -> Result<AirBall, &'static str> {
        if self.inspect(g, now).is_some() {
            return Err("已有浮泡。");
        }
        if !g.allowed
            || !finite(center)
            || !radius.is_finite()
            || !g.anchor.iter().all(|v| v.is_finite())
        {
            return Err("当前不能放置浮泡。");
        }
        let (x, yl, yh, zl, zh, rl, rh) = if g.mature {
            (0.48, 0.60, 1.25, 0.10, 0.62, 0.025, 0.055)
        } else {
            (0.46, 0.18, 0.58, -0.06, 0.40, 0.018, 0.043)
        };
        if center[0].abs() > x
            || center[1] < yl
            || center[1] > yh
            || center[2] < zl
            || center[2] > zh
            || radius < rl
            || radius > rh
        {
            return Err("浮泡位置超出活动范围。");
        }
        self.serial = self.serial.checked_add(1).ok_or("浮泡计数已满。")?;
        let ball = AirBall {
            lease: self.serial,
            revision: 1,
            center,
            radius,
            spent: false,
            from: None,
        };
        self.current = Some(Current {
            ball,
            grant: g,
            opened: now,
            deadline: now + Duration::from_secs(3),
        });
        Ok(ball)
    }
    // Caller must have tested real currently rendered hand and other surfaces.
    // The authority verifies the receipt's lifetime, local metre geometry and direction.
    // No renderer statement can mutate the 2D floor toy or conversation state.
    pub fn contact(&mut self, g: Grant, w: Witness, now: Instant) -> Result<AirBall, &'static str> {
        let ball = self.inspect(g, now).ok_or("浮泡已收起。")?;
        if w.lease != ball.lease
            || w.revision != ball.revision
            || ball.spent
            || !finite(w.point)
            || !finite(w.previous)
            || !w.clearance.is_finite()
            || w.clearance <= ball.radius
        {
            return Err("浮泡回执已失效。");
        }
        let age = now.duration_since(self.current.as_ref().unwrap().opened);
        if age < Duration::from_millis(100) || age > Duration::from_secs(2) {
            return Err("触碰不在活动时间内。");
        }
        if w.mesh > 10_000 || w.primitive > 10_000 || w.triangle > 10_000_000 {
            return Err("无效蒙皮见证。");
        }
        let ray = sub(ball.center, w.point);
        let distance = len(ray);
        let old = len(sub(ball.center, w.previous));
        let movement = sub(w.point, w.previous);
        if distance > ball.radius + 0.0005
            || distance < ball.radius * 0.65
            || old <= ball.radius
            || old > ball.radius + 0.03
            || len(movement) > 0.035
        {
            return Err("没有有效的相向表面接触。");
        }
        let normal = ray.map(|x| x / distance);
        let approach = dot(movement, normal);
        if approach <= 0.00005 {
            return Err("手没有向浮泡移动。");
        }
        let travel = (approach * 60. * 2.2).clamp(0.12, 0.38) * 0.32;
        let endpoint = std::array::from_fn(|i| ball.center[i] + normal[i] * travel);
        if !finite(endpoint) || endpoint[1] < ball.radius || len(endpoint) > 2. {
            return Err("浮泡离开局部活动范围。");
        }
        let c = self.current.as_mut().unwrap();
        c.ball = AirBall {
            center: endpoint,
            revision: ball.revision + 1,
            from: Some(ball.center),
            spent: true,
            ..ball
        };
        c.deadline = now + Duration::from_millis(1100);
        Ok(c.ball)
    }
    // User menu action only. Once nudged an autonomous reach can't revive this lease.
    pub fn nudge(
        &mut self,
        g: Grant,
        lease: u64,
        revision: u64,
        now: Instant,
    ) -> Result<AirBall, &'static str> {
        let ball = self.inspect(g, now).ok_or("浮泡已收起。")?;
        if ball.lease != lease || ball.revision != revision || ball.spent {
            return Err("浮泡回执已失效。");
        }
        let mut endpoint = ball.center;
        endpoint[0] += if endpoint[0] < 0. { -0.10 } else { 0.10 };
        let c = self.current.as_mut().unwrap();
        c.ball = AirBall {
            center: endpoint,
            revision: ball.revision + 1,
            from: Some(ball.center),
            spent: true,
            ..ball
        };
        c.deadline = now + Duration::from_millis(1100);
        Ok(c.ball)
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    fn grant() -> Grant {
        Grant {
            life: 7,
            host_epoch: 10,
            anchor: [0.4, 0.7],
            mature: false,
            allowed: true,
        }
    }
    fn offer(s: &mut AirBallLease, g: Grant, t: Instant) -> AirBall {
        s.offer(g, [-0.25, 0.32, 0.12], 0.026, t).unwrap()
    }
    fn witness(b: AirBall) -> Witness {
        Witness {
            lease: b.lease,
            revision: b.revision,
            point: [b.center[0] + 0.025, b.center[1], b.center[2]],
            previous: [b.center[0] + 0.029, b.center[1], b.center[2]],
            mesh: 66,
            primitive: 16,
            triangle: 4822,
            clearance: 0.031,
        }
    }
    #[test]
    fn accepted_once() {
        let t = Instant::now();
        let g = grant();
        let mut s = AirBallLease::default();
        let b = offer(&mut s, g, t);
        let w = witness(b);
        let c = s.contact(g, w, t + Duration::from_millis(530)).unwrap();
        assert!(
            c.spent && c.revision == 2 && c.center[0] < b.center[0] && c.from == Some(b.center)
        );
        assert!(s.contact(g, w, t + Duration::from_millis(540)).is_err());
        assert!(s.inspect(g, t + Duration::from_secs(3)).is_none());
        assert!(offer(&mut s, g, t + Duration::from_secs(4)).lease > b.lease);
    }
    #[test]
    fn stale_foreground_motion_form_hidden_and_nudge() {
        let t = Instant::now();
        let mut s = AirBallLease::default();
        let g = grant();
        for other in [
            Grant { life: 8, ..g },
            Grant {
                host_epoch: 11,
                ..g
            },
            Grant {
                anchor: [0.403, 0.7],
                ..g
            },
            Grant { mature: true, ..g },
            Grant {
                allowed: false,
                ..g
            },
        ] {
            let b = offer(&mut s, g, t);
            assert!(s
                .contact(other, witness(b), t + Duration::from_millis(500))
                .is_err());
            assert!(s.inspect(g, t).is_none());
        }
        let b = offer(&mut s, g, t);
        let n = s
            .nudge(g, b.lease, b.revision, t + Duration::from_millis(160))
            .unwrap();
        assert!(n.spent && n.revision == 2);
        assert!(s
            .contact(g, witness(b), t + Duration::from_millis(500))
            .is_err());
        assert!(s
            .nudge(g, b.lease, b.revision, t + Duration::from_millis(520))
            .is_err());
        s.cancel();
        let b = offer(&mut s, g, t);
        s.cancel();
        assert!(s
            .contact(g, witness(b), t + Duration::from_millis(530))
            .is_err());
    }
    #[test]
    fn no_screen_or_forged_geometry() {
        let t = Instant::now();
        let mut s = AirBallLease::default();
        let g = grant();
        assert!(s.offer(g, [0., 0., 0.], 0.026, t).is_err());
        let b = offer(&mut s, g, t);
        let w = witness(b);
        for bad in [
            Witness {
                point: [w.point[0], w.point[1], w.point[2] + 0.1],
                ..w
            },
            Witness {
                previous: w.point,
                ..w
            },
            Witness {
                point: [f64::NAN, 0., 0.],
                ..w
            },
            Witness { revision: 0, ..w },
            Witness { lease: 0, ..w },
            Witness {
                previous: [w.point[0] + 0.10, w.point[1], w.point[2]],
                ..w
            },
        ] {
            assert!(s.contact(g, bad, t + Duration::from_millis(500)).is_err());
        }
        assert!(s.contact(g, w, t + Duration::from_millis(10)).is_err());
        assert!(s.contact(g, w, t + Duration::from_millis(500)).is_ok());
    }
}
pub enum AirBallRequest {
    Inspect,
    Offer {
        life: u64,
        center: [f64; 3],
        radius: f64,
    },
    Contact(Witness),
    Nudge {
        lease: u64,
        revision: u64,
    },
    Cancel {
        lease: u64,
    },
}

#[cfg(test)]
mod measured_witnesses {
    use super::*;
    #[test]
    fn actual_two_forms_two_sites_and_blocked() {
        let now = Instant::now();
        // chibi A, actual real mesh witness from independent 60Hz capture.
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: false,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [-0.25928245045054565, 0.31824129263258866, 0.117114946226737],
                0.02585685563931474,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [
                -0.24859676072775816,
                0.3153451134170998,
                0.09555384121135754,
            ],
            previous: [-0.24922395956353713, 0.3169471301144488, 0.0932712374871565],
            mesh: 66,
            primitive: 16,
            triangle: 4822,
            clearance: 0.030349137674157037,
        };
        assert_eq!(
            s.contact(g, w, now + Duration::from_millis(533)).is_ok(),
            true
        );
        // chibi B, actual real mesh witness from independent 60Hz capture.
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: false,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [0.2985926184950422, 0.3359082484608513, 0.09944055435649209],
                0.02585685563931474,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [
                0.28477782508667726,
                0.32934649855773324,
                0.07980871682027083,
            ],
            previous: [0.2842137983551708, 0.3328262523664177, 0.07696315701503026],
            mesh: 66,
            primitive: 16,
            triangle: 2686,
            clearance: 0.03223680001602847,
        };
        assert_eq!(
            s.contact(g, w, now + Duration::from_millis(583)).is_ok(),
            true
        );
        // mature A, actual real mesh witness from independent 60Hz capture.
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: true,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [
                    -0.02729783242304682,
                    0.9616218044588387,
                    0.34620280929942665,
                ],
                0.0365869175568223,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [
                -0.019975452601197853,
                0.9494477571391686,
                0.3125186063028844,
            ],
            previous: [
                -0.019655619164228977,
                0.9488616482526939,
                0.3105806778127987,
            ],
            mesh: 15,
            primitive: 3,
            triangle: 712,
            clearance: 0.0375869175568223,
        };
        assert_eq!(
            s.contact(g, w, now + Duration::from_millis(817)).is_ok(),
            true
        );
        // mature B, actual real mesh witness from independent 60Hz capture.
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: true,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [0.08630821839916164, 0.9785680315607893, 0.36575442347964776],
                0.0365869175568223,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [0.07759376677936954, 0.9685658233797506, 0.332564834725196],
            previous: [0.07741476600793022, 0.9683888301764555, 0.33174604797723756],
            mesh: 15,
            primitive: 3,
            triangle: 1773,
            clearance: 0.0375869175568223,
        };
        assert_eq!(
            s.contact(g, w, now + Duration::from_millis(933)).is_ok(),
            true
        );
        // chibi blocked, actual real mesh witness from independent 60Hz capture.
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: false,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [0.22975806999575504, 0.2899339687386874, 0.0829108146908433],
                0.02585685563931474,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [0.2460911134925184, 0.28714621386925104, 0.06481952405022506],
            previous: [
                0.24713641845442416,
                0.28723695437452446,
                0.06392604786420937,
            ],
            mesh: 66,
            primitive: 16,
            triangle: 683,
            clearance: 0.00036691017335708663,
        };
        assert_eq!(
            s.contact(g, w, now + Duration::from_millis(317)).is_ok(),
            false
        );
    }
}

#[cfg(test)]
mod visible_dynamic_measurements {
    use super::*;
    #[test]
    fn current_rendered_morph_and_hand_depth_receipts() {
        let now = Instant::now();
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: false,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [-0.25928245045054565, 0.3182412926325886, 0.117114946226737],
                0.02585685563931474,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [
                -0.2484581126289661,
                0.31729556583953195,
                0.09502209420923584,
            ],
            previous: [-0.24895688641275857, 0.3170940971262316, 0.0930125188325545],
            mesh: 66,
            primitive: 16,
            triangle: 5893,
            clearance: 0.03089290873329228,
        };
        assert!(s.contact(g, w, now + Duration::from_millis(533)).is_ok());
        let mut s = AirBallLease::default();
        let g = Grant {
            life: 7,
            host_epoch: 9,
            anchor: [0.4, 0.7],
            mature: true,
            allowed: true,
        };
        let b = s
            .offer(
                g,
                [
                    -0.02729783242304682,
                    0.9616218044588387,
                    0.34620280929942665,
                ],
                0.0365869175568223,
                now,
            )
            .unwrap();
        let w = Witness {
            lease: b.lease,
            revision: b.revision,
            point: [-0.020356784166410735, 0.9498939550050823, 0.314345519569015],
            previous: [-0.02004538193938575, 0.9493221082384811, 0.312509709580384],
            mesh: 15,
            primitive: 3,
            triangle: 712,
            clearance: 0.0365879175568223,
        };
        assert!(s.contact(g, w, now + Duration::from_millis(833)).is_ok());
    }
}
