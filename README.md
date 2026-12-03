# FRC Wiring Sim

Lay out and check FRC robot wiring in your browser. Drag in parts, wire them up,
and the wiring check tells you what's wrong before you build it. Turn the power
on to see each device's status lights the way they'd look on the real robot.

**Use it online:** https://camelder0-dot.github.io/frc-wiring-sim/

Made by [FRC Team 4982, Olympus Robotics](https://team4982.com). We built it for
our own team, then opened it up for everyone.

> **Heads up:** this was built quickly with an AI coding assistant and hasn't been
> tested much. Specs may be wrong. Don't treat it as the source of truth for
> inspection; check the game manual and manufacturer docs. Corrections welcome.

## What's in it

- **Control:** roboRIO 2.0 (2026), SystemCore (2027), VH-109 radio
- **Power:** battery, 120A main breaker, CTRE PDP 2.0, REV PDH
- **Motors:** Kraken X60, Kraken X44, and a one-click swerve module (X60 drive + X44 steer)
- **Sensors & vision:** Limelight 4, ThriftyCam, CANcoder, Pigeon 2.0
- **Connectors:** Powerpole, SB50, WAGO lever nuts, CAN connectors, CAN terminator
- **Other motors:** Falcon 500, SPARK MAX, SPARK Flex, NEO, NEO Vortex

## Features

- Power, CAN, Ethernet and USB wires that only connect to the right kind of port
- Wire gauge and color for power wires; pick your own CAN-H / CAN-L colors
- Labeled boxes to group parts ("Swerve drive", "Intake")
- Rotate (R) and flip (M) parts, boxes and groups so wires don't cross
- Wiring check: breakers and channels, wire sizes, polarity, shorts, CAN chains
  and termination, duplicate CAN IDs, radio and camera connections. Each problem
  says how to fix it and why
- A built-in wiring guide for new team members
- Status lights that follow each manufacturer's real light codes (hover a light to read it)
- Several diagrams saved in your browser (**My diagrams**), plus save/open files,
  share links, and PNG export
- Works on phones and tablets: pinch to zoom, drag anywhere (even across wires) to
  pan, tap a port and then another to wire, a full-screen button, and the parts,
  details and wiring check in tabs at the bottom

Wire sizes and breaker rules follow the 2026 game manual. Use the roboRIO 2.0 for
2026 robots; SystemCore is the 2027 controller and still preview hardware, so its
connector positions are approximate. The roboRIO's connector positions are simplified. Always
check the current game manual before inspection.

## Run it yourself

It's plain HTML, CSS and JavaScript with no build step. Serve the folder with any
static web server, for example:

```
python -m http.server 5173
```

then open http://localhost:5173.

## Contributing

Parts live in `js/parts.js` as plain data, and the wiring rules live in
`js/checker.js`. Run the tests with `node tests/check.test.mjs` (no install
needed). See [CONTRIBUTING.md](CONTRIBUTING.md) for how the code fits together,
how to add a part or a rule, and how to send a fix.

## License

MIT. See [LICENSE](LICENSE).
