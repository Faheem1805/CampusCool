# CampusCool AI

Liwa University hackathon prototype for cooling and lighting decisions across six fictional rooms. The dashboard runs locally with native HTML, CSS, JavaScript and checked-in CSVs. All results are from a **synthetic campus scenario**.

## Launch

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory public
```

Open [the local simulation](http://127.0.0.1:8000/). Any static HTTP server can serve `public/`. The app uses no external assets or services. Dark mode is the default. The header toggle remembers the chosen theme on the same browser and origin.

For Vercel, import `Faheem1805/CampusCool` with the repository root as the root directory. `vercel.json` publishes `public/` as a static site. The project needs no build command or environment variables.

```sh
python scripts/generate_data.py --seed 42
node --test tests/model.test.mjs
```

The generator uses only the Python standard library. The seed produces five training weeks from 12 October to 15 November 2026, followed by the held-out week of 16–22 November. The timetable is an illustrative stand-in for a facilities export. **Details** opens the room readings, charts and CSV export. **Evidence & data** includes the data dictionary, thresholds, model parameters and pilot inputs.

## 90-second presenter walkthrough

Use the labeled timeline milestones to jump directly to a decision and highlight the current beat. The scenario buttons open the lead-up to each scene.

1. **0:00–0:30 · Monday 16 November, Lecture Hall (R101).** The simulation opens paused at **10:15 GST**, with Auto off. Choose **Class no-show** to rewind to 09:45 and watch the first and second valid zero readings. Click **Apply setback**. CampusCool raises the setpoint to 27.5 °C and the room lights fade. Advance to 11:45 to show **6.60 kWh** saved.
2. **0:30–0:55 · Tuesday 17 November, Computing Lab (R310), 08:00.** Choose **Warm room** and **Start pre-cooling**. At 08:15, the room has used 2.05 kWh more than fixed. Advance to 09:00. At arrival, fixed is 25.6 °C and controlled is 23.6 °C, against the default 22–25 °C comfort band.
3. **0:55–1:10 · Wednesday 18 November, Study Studio (R405), 18:45.** Choose **Study group** and advance to 19:00 to see people arrive in both rooms. Nine sensed occupants override the empty timetable. **Use occupied settings** switches on the CampusCool lights. **Sensor dropout** opens Seminar Room (R204) at 11:15 Thursday to show the scheduled fallback.
4. **1:10–1:30 · Reporting.** Open **Details** to export CSV and find **Impact & assumptions**. Scrub back to the opening decision and use **Undo recommendation** to change the replay branch. Reset restores the paused opening decision and clears actions and Auto changes. Theme and edited assumptions are kept on reset.

## Worked example

Reset, apply the Lecture Hall recommendation at 10:15 Monday and advance to 11:45. Across those six R101 intervals, fixed uses **3.00 kWh HVAC + 3.60 kWh lights**. Controlled uses **0.00 kWh**. That saves **6.60 kWh**, or **AED 1.98** at the illustrative AED 0.30/kWh tariff and **2.64 kg CO₂e** at 0.40 kg CO₂e/kWh. Filter the CSV by `room_id = R101` and interval starts from 10:15 through 11:30, then sum `saved_kwh`. Each row measures the same interval under both policies. The other rooms are unchanged by this decision, so campus savings at that clock time also total 6.60 kWh. This partial replay yields no annual estimate.

To reproduce a complete Auto benchmark, reset, scrub to **Monday 00:00**, enable Auto, then scrub to **Saturday 00:00**. The five completed weekdays total 946.3083 fixed vs 664.2833 controlled kWh across six rooms, a difference of 282.025 kWh. The annual calculator uses their 56.405 kWh/day mean and the editable comparable days/year. The default tariff, grid factor and item prices are editable illustrative assumptions for Abu Dhabi in November 2026.

## Model and verification

The learned forecast groups valid same-room readings by weekday, hour and booking status and smooths toward that room’s broader scheduled or unscheduled rate. On 4,029 valid held-out pairs, Brier scores were **0.0142 learned** and **0.0176 timetable-only**. The target is presence at the forecast timestamp. No demonstration-week observation enters training.

The two policies share generated weather, daylight, occupancy and initial temperature. Fixed operation has assumed weekday HVAC and lighting hours. Each policy evolves its own first-order thermal state. The model uses three five-minute thermostat steps per interval, rated electrical input × COP 2.8 for thermal cooling capacity, and 0.105 kW of heat per person. Model limitations include equipment startup costs, humidity control, building-wide interactions and occupancy responses to discomfort. Comfort uses the interval-end temperature and counts occupied room-minutes. The room cutaways visualize light commands and predicted compressor activity during the displayed interval. They show representative occupants when the sensed count exceeds the number of drawn seats.

Five Node tests cover integration, fixed-policy parity, forecast cutoffs, vacancy grace, sensor dropout, scenario actions, occupied discomfort, deterministic branching, sum/CSV reconciliation, and financial assumptions. Edge smoke testing covered all four moments, manual and Auto control, play/pause and speed, alert navigation, scrub/undo/reset, both themes with reload persistence, responsive width, impact edits, and CSV download. The browser check found no script errors or failed assets.
