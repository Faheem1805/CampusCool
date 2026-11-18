"""Build deterministic CampusCool input data using only the Python standard library."""

import argparse
import csv
import math
import random
from datetime import datetime, timedelta, timezone
from pathlib import Path

GST = timezone(timedelta(hours=4))
START = datetime(2026, 10, 12, tzinfo=GST)
DEMO = START + timedelta(weeks=5)
OUT = Path(__file__).resolve().parents[1] / 'public' / 'data'

# Electrical ratings and thermal capacity are independent inputs.
ROOMS = [
    ('R101', 'Lecture Hall', 'Lecture hall', 90, 12, 2.4, 23.5, 27.5, 11, 0.82, 8, 18, 0.19, 350),
    ('R204', 'Seminar Room', 'Classroom', 32, 4.8, 0.95, 23.5, 27.5, 5, 0.37, 8, 18, 0.42, 350),
    ('R310', 'Computing Lab', 'Lab', 28, 8.2, 1.3, 23, 27.5, 5.3, 0.56, 9, 18, 0.23, 500),
    ('R405', 'Study Studio', 'Study room', 20, 3.5, 0.7, 23.5, 27.5, 4.8, 0.34, 9, 18, 0.47, 350),
    ('R502', 'Faculty Office', 'Office', 12, 3.3, 0.55, 24, 28, 4.6, 0.32, 8, 17, 0.52, 350),
    ('R206', 'Project Room', 'Classroom', 24, 4.1, 0.8, 23.5, 27.5, 4.5, 0.35, 8, 18, 0.33, 350),
]
ROOM_FIELDS = ('room_id display_name room_type capacity cooling_electrical_kw lighting_kw '
               'occupied_setpoint_c setback_setpoint_c thermal_capacity_kwh_per_c '
               'heat_exchange_kw_per_c baseline_open_hour baseline_close_hour daylight_transmission task_lux').split()
TABLE_FIELDS = 'room_id local_date start_time end_time session_label expected_headcount'.split()
SENSOR_FIELDS = ('timestamp room_id occupancy_count indoor_temp_c outdoor_temp_c humidity_pct '
                 'illuminance_lux hvac_kw lighting_kw quality_flag available_daylight_lux '
                 'actual_occupancy_count').split()
SCHEDULE = [
    [(10, 12, 'Foundations lecture', 63), (14, 15.5, 'Systems lecture', 55)],
    [(9, 10.5, 'Seminar', 24), (11, 12.5, 'Applied methods', 26), (14, 16, 'Workshop', 22)],
    [(9, 11, 'Programming practical', 22), (13, 15, 'Computing lab', 21)],
    [(11, 12.5, 'Peer tutoring', 8), (15, 16, 'Study session', 11)],
    [(8.5, 12, 'Office hours', 6), (13.5, 16.5, 'Faculty work', 7)],
    [(9.5, 11, 'Project clinic', 14), (13, 14.5, 'Design workshop', 18)],
]


def clock(quarters):
    return f'{quarters // 4:02}:{quarters % 4 * 15:02}'


def write_csv(name, fields, rows):
    with (OUT / name).open('w', encoding='utf-8', newline='') as handle:
        writer = csv.writer(handle, lineterminator='\n')
        writer.writerow(fields)
        writer.writerows(rows)


def clean_readings(raw):
    """Last duplicate wins. Preserve unknown occupancy and identify stale/dropout observations."""
    records = {row[:2]: row for row in raw}
    for key in sorted(records):
        row = list(records[key])
        if row[9] in {'stale', 'dropout'} or row[2] is None:
            row[2] = None
            if row[9] == 'valid':
                row[9] = 'missing'
        yield row


def generate(seed):
    rng = random.Random(seed)
    timetable, readings = [], []
    temperatures = [27.0] * len(ROOMS)
    running = [False] * len(ROOMS)
    previous_power = [0.0] * len(ROOMS)
    previous_lights = [0.0] * len(ROOMS)
    for day_index in range(42):
        day = START + timedelta(days=day_index)
        weekday = day.weekday() < 5
        demo_day = (day - DEMO).days
        weather = rng.uniform(-1.1, 1.8)
        if demo_day == 1:
            weather += 2.2
        cloud = rng.uniform(0.65, 1)
        occupancy = [[0] * 96 for _ in ROOMS]
        for ri, room in enumerate(ROOMS):
            if not weekday:
                continue
            for si, (start, end, title, expected) in enumerate(SCHEDULE[ri]):
                if ri == 3 and day.weekday() in {2, 4} and si == 1:
                    continue
                first, last = int(start * 4), int(end * 4)
                timetable.append((room[0], day.date(), clock(first), clock(last), title, expected))
                historical_no_show = ri == 0 and si == 0 and day.weekday() == 0 and day_index in {7, 21}
                if (demo_day == 0 and ri == 0 and si == 0) or historical_no_show:
                    continue
                arrival = first + rng.choices([-1, 0, 1], [1, 7, 2])[0]
                departure = last + rng.choice([-1, 0, 0, 0, 1])
                if demo_day == 1 and ri == 2 and si == 0:
                    arrival = first
                if demo_day == 3 and ri == 1 and si == 1:
                    arrival = first
                if demo_day == 4 and ri == 5 and si == 1:
                    departure = last - 4  # Early finish, 13:30.
                for q in range(arrival, departure):
                    count = round(expected * rng.uniform(0.68, 0.98))
                    occupancy[ri][q] = max(1, round(count * 0.78)) if q == arrival or q == departure - 1 else count
            if ri == 3 and (demo_day == 2 or day_index in {2, 9, 23}):
                for q in range(76, 82):  # 19:00 to 20:30.
                    occupancy[ri][q] = rng.randint(8, 13)
        for q in range(96):
            timestamp = (day + timedelta(minutes=q * 15)).isoformat(timespec='minutes')
            hour = q / 4
            outdoor = round(28.7 + weather + 5.9 * math.cos((hour - 15) * math.tau / 24), 2)
            solar = max(0, math.sin((hour - 6.5) * math.pi / 11.5)) if 6.5 <= hour <= 18 else 0
            for ri, room in enumerate(ROOMS):
                _, _, _, _, electrical, lights, setpoint, _, capacity, exchange, opens, closes, trans, target = room
                occupants = occupancy[ri][q]
                opened = weekday and opens <= hour < closes
                daylight = round(1200 * cloud * trans * solar)
                measured = daylight + (target if opened else 0)
                humidity = round(47 + (29 - outdoor) * 1.15 + occupants * 0.06, 1)
                quality = 'valid'
                if demo_day == 3 and ri == 1 and 45 <= q <= 47:
                    quality = 'dropout' if q == 45 else 'stale'
                elif demo_day < 0 and rng.random() < 0.006:
                    quality = rng.choice(['stale', 'dropout', 'missing'])
                row = (timestamp, room[0], occupants if quality != 'missing' else None,
                       round(temperatures[ri], 5), outdoor, humidity if quality != 'dropout' else None,
                       measured if quality != 'dropout' else None, round(previous_power[ri], 5),
                       previous_lights[ri], quality, daylight, occupants)
                if day_index == 0 and q == 32 and ri == 0:
                    readings.append(row[:2] + (None,) + row[3:])  # Raw duplicate superseded by valid record.
                readings.append(row)
                duty = 0
                for _ in range(3):
                    temp = temperatures[ri]
                    running[ri] = opened and temp > setpoint + (-0.25 if running[ri] else 0.25)
                    duty += running[ri]
                    heat = exchange * (outdoor - temp) + 0.105 * occupants
                    temperatures[ri] += (heat - electrical * 2.8 * running[ri]) / 12 / capacity
                previous_power[ri] = electrical * duty / 3
                previous_lights[ri] = lights if opened else 0
    OUT.mkdir(parents=True, exist_ok=True)
    write_csv('room.csv', ROOM_FIELDS, ROOMS)
    write_csv('timetable.csv', TABLE_FIELDS, timetable)
    write_csv('sensor_reading.csv', SENSOR_FIELDS, clean_readings(readings))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seed', type=int, default=42)
    generate(parser.parse_args().seed)
