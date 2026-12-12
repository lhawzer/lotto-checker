#!/usr/bin/env python3
"""Write calendar files (reminders/*.ics) with each game's draw schedule.

Opening one on a phone adds a repeating event at draw time with an alert 2 hours
before, so you remember to buy a ticket. Re-run only if the draw schedule changes:
    python3 scripts/make_reminders.py
"""

import datetime as dt
import os

APP_URL = "https://lhawzer.github.io/lotto-checker/"
OUT_DIR = os.path.join(os.path.dirname(__file__), "..", "reminders")
ANCHOR = dt.date(2026, 12, 13)  # events repeat from the first draw on or after this date
ALERT_BEFORE = "-PT2H"

DAY_CODES = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"]  # Python weekday order
# file name, game name, draw weekdays (Mon=0), draw hour
GAMES = [
    ("6-58", "Ultra Lotto 6/58", [1, 4, 6], 21),
    ("6-55", "Grand Lotto 6/55", [0, 2, 5], 21),
    ("6-49", "Superlotto 6/49", [1, 3, 6], 21),
    ("6-45", "Megalotto 6/45", [0, 2, 4], 21),
    ("6-42", "Lotto 6/42", [1, 3, 5], 21),
    ("6d", "6D Lotto", [1, 3, 5], 21),
    ("4d", "4D Lotto", [0, 2, 4], 21),
]
for slot, hour in (("2pm", 14), ("5pm", 17), ("9pm", 21)):
    GAMES.append((f"3d-{slot}", f"3D Lotto (Swertres) {slot.upper()}", list(range(7)), hour))
    GAMES.append((f"2d-{slot}", f"2D Lotto (EZ2) {slot.upper()}", list(range(7)), hour))

VTIMEZONE = """BEGIN:VTIMEZONE
TZID:Asia/Manila
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:+0800
TZOFFSETTO:+0800
TZNAME:PHT
END:STANDARD
END:VTIMEZONE"""


def ics(slug, name, days, hour):
    first = ANCHOR
    while first.weekday() not in days:
        first += dt.timedelta(days=1)
    start = dt.datetime.combine(first, dt.time(hour))
    rule = "FREQ=DAILY" if len(days) == 7 else "FREQ=WEEKLY;BYDAY=" + ",".join(DAY_CODES[d] for d in days)
    when = start.strftime("%-I%p")
    lines = [
        "BEGIN:VCALENDAR",
        "VERSION:2.0",
        "PRODID:-//Lotto Checker PH//Draw reminders//EN",
        "CALSCALE:GREGORIAN",
        "METHOD:PUBLISH",
        f"X-WR-CALNAME:{name} draws",
        VTIMEZONE,
        "BEGIN:VEVENT",
        f"UID:draw-{slug}@lotto-checker-ph",
        "DTSTAMP:20261212T000000Z",
        f"DTSTART;TZID=Asia/Manila:{start:%Y%m%dT%H%M%S}",
        "DURATION:PT15M",
        f"RRULE:{rule}",
        f"SUMMARY:{name} draw ({when})",
        f"DESCRIPTION:Buy your ticket before the draw. Check it after the draw at {APP_URL}",
        f"URL:{APP_URL}",
        "TRANSP:TRANSPARENT",
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        f"DESCRIPTION:{name} draw at {when} today. Buy your ticket!",
        f"TRIGGER:{ALERT_BEFORE}",
        "END:VALARM",
        "END:VEVENT",
        "END:VCALENDAR",
    ]
    out = []
    for line in "\n".join(lines).split("\n"):
        # Calendar files must wrap lines longer than 75 bytes (continuation lines start with a space).
        while len(line.encode()) > 75:
            out.append(line[:74])
            line = " " + line[74:]
        out.append(line)
    return "\r\n".join(out) + "\r\n"


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for slug, name, days, hour in GAMES:
        path = os.path.join(OUT_DIR, f"{slug}.ics")
        with open(path, "w", encoding="utf-8", newline="") as f:
            f.write(ics(slug, name, days, hour))
    print(f"Wrote {len(GAMES)} files to {os.path.normpath(OUT_DIR)}")


if __name__ == "__main__":
    main()
