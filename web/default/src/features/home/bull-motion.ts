/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
// The runner stays near the world origin. One metre of track travel advances
// both the rig and everything rooted in the ground by exactly one metre.
export const WALL_Z = 1.56
export const SPEED = 6.4
export const STRIDE = 3.2
const PASS_SECONDS = 3.85
const WIND_UP = 0.215
const CONTACT = 0.465
const CLEAR = 0.94

// Integral of a smooth speed ramp: full speed -> 22% at contact -> full speed.
// Unlike slowing just the playback of the stones, this keeps the head, ground,
// feet, and rigid bodies together through the slow-motion shot.
function simulationSeconds(seconds: number) {
  const ramp = seconds < 0 ? 0.27 : 1.24
  const u = Math.min(1, Math.abs(seconds) / ramp)
  return (
    seconds - Math.sign(seconds) * 0.78 * ramp * (u - u * u * u * (1 - 0.5 * u))
  )
}

export class ChargeClock {
  // Scroll selects the destination. The camera can lag a fast scroll. The DOM
  // is never scrolled from here, so native touch, keyboard and links still work.
  progress = 0
  time = 0
  wallTime = 10
  private destination = 0
  private crossing = false

  // Keep text at a readable position even if the wheel stops halfway
  // between two anchors. Only move it while the camera is travelling.
  panel(index: number) {
    if (index > this.destination || this.progress < index - 0.222) return 'next'
    if (this.progress > index + (index < this.destination ? 0.055 : 0.2)) {
      return 'past'
    }
    return 'active'
  }

  seek(target: number) {
    this.progress = this.destination = Math.round(target)
    this.crossing = false
    this.wallTime = 10
    this.time = 5
  }

  advance(target: number, delta: number) {
    // Leave a dead band so a trackpad settling on a boundary cannot retrigger it.
    while (this.destination < 2 && target >= this.destination + 0.38) {
      this.destination++
    }
    while (this.destination > 0 && target < this.destination - 0.72) {
      this.destination--
    }
    const dt = Math.min(0.06, Math.max(0, delta))
    const before = this.progress
    if (this.crossing && this.destination === 0 && before < 0.28) {
      this.crossing = false
      this.wallTime = 10
    }
    const preview = Math.max(
      0,
      Math.min(0.067, (target - this.destination) * 0.18)
    )
    // After the rock face enters the shot let it collapse even if the user
    // lifts the wheel or has already scrolled to the next chapter.
    const goal = Math.max(this.destination + preview, this.crossing ? CLEAR : 0)
    // Hold the low tracking shot for a full footfall on the way into the cave.
    const tracking = this.destination === 2 && before > 1.1 && before < 1.207
    const step = dt / (tracking ? 7.65 : PASS_SECONDS)
    const next =
      before < goal
        ? Math.min(goal, before + step)
        : Math.max(goal, before - dt * 0.92)
    // The only cliff is on the approach to the meadow. Keep the trigger in
    // absolute scroll coordinates so the cave pass never replays the strike.
    if (next > before && before < 0.28 && next >= WIND_UP) {
      this.crossing = true
    }
    this.progress = next
    if (!this.crossing) {
      const seconds = tracking ? dt * 0.58 : dt
      this.time += seconds
      this.wallTime += seconds
      return
    }
    this.wallTime = simulationSeconds((next - CONTACT) * PASS_SECONDS)
    this.time +=
      this.wallTime - simulationSeconds((before - CONTACT) * PASS_SECONDS)
    if (next >= CLEAR) this.crossing = false
  }
}
