// Выжимка пульса по тренировкам с часов (/api/activity/intensity). Сеть —
// по открытию аналитики; последний ответ лежит в IndexedDB, чтобы без сети
// карточки не пропадали.
import { useEffect, useState } from "react";
import { authHeader } from "./auth";
import * as db from "./db";
import type { IntensityIndex } from "./analytics/intensity";

const KEY = "cache:intensity";
const EMPTY: IntensityIndex = { items: [], watchBounds: null };
let memo: IntensityIndex | null = null;

export async function fetchIntensity(): Promise<IntensityIndex> {
  const auth = authHeader();
  if (!auth) throw new Error("auth");
  const res = await fetch("/api/activity/intensity", { headers: { Authorization: auth } });
  if (!res.ok) throw new Error(`http ${res.status}`);
  const data = (await res.json()) as IntensityIndex;
  return { items: Array.isArray(data.items) ? data.items : [], watchBounds: data.watchBounds ?? null };
}

export function useIntensity(): IntensityIndex {
  const [data, setData] = useState<IntensityIndex>(memo ?? EMPTY);
  useEffect(() => {
    let alive = true;
    if (!memo) {
      db.get<IntensityIndex>(KEY)
        .then((c) => {
          if (alive && c && !memo) setData(c);
        })
        .catch(() => {});
    }
    fetchIntensity()
      .then((d) => {
        memo = d;
        if (alive) setData(d);
        db.set(KEY, d).catch(() => {});
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return data;
}
