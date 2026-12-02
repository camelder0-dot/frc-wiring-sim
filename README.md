# FRC Wiring Sim

Lay out and check FRC robot wiring in your browser. Drag in parts, wire them up,
and the wiring check tells you what's wrong before you build it. Turn the power
on to see each device's status lights the way they'd look on the real robot.

**Use it online:** https://camelder0-dot.github.io/frc-wiring-sim/

## What's in it

- **Control:** SystemCore, VH-109 radio
- **Power:** battery, 120A main breaker, CTRE PDP 2.0, REV PDH
- **Motors:** Kraken X60, Kraken X44, and a one-click swerve module (X60 drive + X44 steer)
- **Sensors & vision:** Limelight 4, ThriftyCam, CANcoder, Pigeon 2.0
- **Connectors:** Powerpole, SB50, WAGO lever nuts, CAN connectors, CAN terminator
- **Other motors:** Falcon 500, SPARK MAX, SPARK Flex, NEO, NEO Vortex

## Features

- Power, CAN, Ethernet and USB wires that only connect to the right kind of port
- Wire gauge and color for power wires; pick your own CAN-H / CAN-L colors
- Labeled boxes to group parts ("Swerve drive", "Intake")
- Rotate parts, boxes and groups with the on-canvas ↻ ↺ buttons or the R key
- Wiring check: breakers and channels, wire sizes, polarity, shorts, CAN chains
  and termination, duplicate CAN IDs, radio and camera connections
- Status lights that follow each manufacturer's real light codes (hover a light to read it)
- Several diagrams saved in your browser (**My diagrams**), plus save/open files,
  share links, and PNG export

The wiring rules follow the FRC wiring guides as of the 2026 season. Always check
the current game manual before inspection. SystemCore is still preview hardware,
so its connector positions are approximate.

## Run it yourself

It's plain HTML, CSS and JavaScript with no build step. Serve the folder with any
static web server, for example:

```
python -m http.server 5173
```

then open http://localhost:5173.

## Adding a part

Parts live in `js/parts.js`. Each one is plain data: a drawing, a list of ports,
and a few facts the checker uses. Copy a similar part and change it.

## License

MIT. See [LICENSE](LICENSE).
