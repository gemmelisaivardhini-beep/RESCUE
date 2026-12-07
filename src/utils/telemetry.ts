export type DeviceTelemetry = {
  locationLabel: string;
  latitude: number | null;
  longitude: number | null;
  batteryPercent: number | null;
  geoStatus: "ready" | "denied" | "unavailable";
};

type NavigatorWithBattery = Navigator & {
  getBattery?: () => Promise<{ level: number }>;
};

export async function readDeviceTelemetry(allowLocation = true): Promise<DeviceTelemetry> {
  let batteryPercent: number | null = null;
  const nav = navigator as NavigatorWithBattery;
  if (typeof nav.getBattery === "function") {
    try {
      const battery = await nav.getBattery();
      if (typeof battery?.level === "number" && Number.isFinite(battery.level)) {
        batteryPercent = Math.round(battery.level * 100);
      }
    } catch {
      batteryPercent = null;
    }
  }

  if (!allowLocation) {
    return {
      locationLabel: "Location sharing paused by preference",
      latitude: null,
      longitude: null,
      batteryPercent,
      geoStatus: "unavailable",
    };
  }

  if (!("geolocation" in navigator)) {
    return {
      locationLabel: "Device geolocation unavailable",
      latitude: null,
      longitude: null,
      batteryPercent,
      geoStatus: "unavailable",
    };
  }

  return new Promise<DeviceTelemetry>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude.toFixed(5));
        const lon = Number(position.coords.longitude.toFixed(5));
        resolve({
          locationLabel: `GPS ${lat}, ${lon} (±${Math.round(position.coords.accuracy)}m)`,
          latitude: lat,
          longitude: lon,
          batteryPercent,
          geoStatus: "ready",
        });
      },
      (err) => {
        resolve({
          locationLabel:
            err.code === err.PERMISSION_DENIED
              ? "Location permission denied — manual address or notes supported"
              : "Location signal unavailable — enter location notes if needed",
          latitude: null,
          longitude: null,
          batteryPercent,
          geoStatus: err.code === err.PERMISSION_DENIED ? "denied" : "unavailable",
        });
      },
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 },
    );
  });
}

export function formatTimeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatDateTimeLabel(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString([], {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
