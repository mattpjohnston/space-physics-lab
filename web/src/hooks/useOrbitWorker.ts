import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CannonballWorkerPayload,
  EkfWorkerPayload,
  HohmannWorkerPayload,
  OrbitWorkerRequest,
  OrbitWorkerResponse,
} from "../workers/orbits.worker";

export interface UseOrbitWorkerState {
  hohmannData: HohmannWorkerPayload | null;
  cannonballData: CannonballWorkerPayload | null;
  ekfData: EkfWorkerPayload | null;
  workerError: string | null;
  requestHohmann: (
    params: Omit<Extract<OrbitWorkerRequest, { kind: "hohmann" }>, "kind" | "requestId">,
  ) => void;
  requestCannonball: (
    params: Omit<Extract<OrbitWorkerRequest, { kind: "cannonball" }>, "kind" | "requestId">,
  ) => void;
  requestEkf: (
    params: Omit<Extract<OrbitWorkerRequest, { kind: "ekf" }>, "kind" | "requestId">,
  ) => void;
}

export function useOrbitWorker(): UseOrbitWorkerState {
  const workerRef = useRef<Worker | null>(null);
  const latestHohmannReqRef = useRef(0);
  const latestCannonReqRef = useRef(0);
  const latestEkfReqRef = useRef(0);
  const nextReqIdRef = useRef(0);

  const [hohmannData, setHohmannData] = useState<HohmannWorkerPayload | null>(null);
  const [cannonballData, setCannonballData] = useState<CannonballWorkerPayload | null>(null);
  const [ekfData, setEkfData] = useState<EkfWorkerPayload | null>(null);
  const [workerError, setWorkerError] = useState<string | null>(null);

  useEffect(() => {
    const worker = new Worker(new URL("../workers/orbits.worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;

    worker.onmessage = (event: MessageEvent<OrbitWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === "hohmann") {
        if (msg.requestId === latestHohmannReqRef.current) {
          setHohmannData(msg);
          setWorkerError(null);
        }
      } else if (msg.kind === "cannonball") {
        if (msg.requestId === latestCannonReqRef.current) {
          setCannonballData(msg);
          setWorkerError(null);
        }
      } else if (msg.kind === "ekf") {
        if (msg.requestId === latestEkfReqRef.current) {
          setEkfData(msg);
          setWorkerError(null);
        }
      } else if (msg.kind === "error") {
        setWorkerError(msg.message);
      }
    };

    worker.onerror = (ev) => {
      setWorkerError(ev.message || "Orbit physics worker failed.");
    };

    return () => {
      worker.terminate();
      workerRef.current = null;
    };
  }, []);

  const requestHohmann = useCallback(
    (params: Omit<Extract<OrbitWorkerRequest, { kind: "hohmann" }>, "kind" | "requestId">) => {
      const worker = workerRef.current;
      if (!worker) return;
      nextReqIdRef.current += 1;
      const requestId = nextReqIdRef.current;
      latestHohmannReqRef.current = requestId;
      worker.postMessage({
        kind: "hohmann",
        requestId,
        ...params,
      } satisfies OrbitWorkerRequest);
    },
    [],
  );

  const requestCannonball = useCallback(
    (params: Omit<Extract<OrbitWorkerRequest, { kind: "cannonball" }>, "kind" | "requestId">) => {
      const worker = workerRef.current;
      if (!worker) return;
      nextReqIdRef.current += 1;
      const requestId = nextReqIdRef.current;
      latestCannonReqRef.current = requestId;
      worker.postMessage({
        kind: "cannonball",
        requestId,
        ...params,
      } satisfies OrbitWorkerRequest);
    },
    [],
  );

  const requestEkf = useCallback(
    (params: Omit<Extract<OrbitWorkerRequest, { kind: "ekf" }>, "kind" | "requestId">) => {
      const worker = workerRef.current;
      if (!worker) return;
      nextReqIdRef.current += 1;
      const requestId = nextReqIdRef.current;
      latestEkfReqRef.current = requestId;
      worker.postMessage({
        kind: "ekf",
        requestId,
        ...params,
      } satisfies OrbitWorkerRequest);
    },
    [],
  );

  return {
    hohmannData,
    cannonballData,
    ekfData,
    workerError,
    requestHohmann,
    requestCannonball,
    requestEkf,
  };
}
