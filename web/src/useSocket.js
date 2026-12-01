import { useEffect, useRef, useState, useCallback } from 'react';

// Sunucuyla canlı bağlantı. Kimlik HttpOnly çerezle gider; sunucu oturumsuz
// bağlantıyı reddeder. Oturum düşerse onExpired çağrılır (giriş ekranına dönülür).
export function useSocket({ enabled, onExpired, onNotice, onApiKey }) {
  const [state, setState] = useState(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef(null);
  const cbRef = useRef({ onExpired, onNotice, onApiKey });
  cbRef.current = { onExpired, onNotice, onApiKey };

  useEffect(() => {
    if (!enabled) return undefined;
    let socket;
    let retryTimer;
    let failures = 0;
    let stopped = false;

    function connect() {
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      socket = new WebSocket(`${proto}://${window.location.host}/ws`);
      wsRef.current = socket;
      let opened = false;

      socket.onopen = () => { opened = true; failures = 0; setConnected(true); };
      socket.onclose = (evt) => {
        setConnected(false);
        if (stopped) return;
        // 4401 = oturum geçersiz. Hiç açılamadıysa da (401 ile reddedildiyse)
        // oturumu kontrol et; düşmüşse giriş ekranına dön.
        if (evt.code === 4401) { cbRef.current.onExpired && cbRef.current.onExpired(); return; }
        if (!opened) {
          failures += 1;
          if (failures >= 2) {
            fetch('/api/me', { credentials: 'same-origin' }).then((r) => {
              if (r.status === 401) cbRef.current.onExpired && cbRef.current.onExpired();
            }).catch(() => {});
          }
        }
        retryTimer = setTimeout(connect, Math.min(5000, 1000 + failures * 500));
      };
      socket.onerror = () => { try { socket.close(); } catch (e) {} };
      socket.onmessage = (evt) => {
        let msg;
        try { msg = JSON.parse(evt.data); } catch (e) { return; }
        if (msg.type === 'STATE') setState(msg.state);
        // STATUS: katalog değişmedi, yalnızca durum/ilerleme/config güncellendi
        else if (msg.type === 'STATUS') setState((prev) => (prev ? { ...prev, ...msg.status } : prev));
        else if (msg.type === 'NOTICE') cbRef.current.onNotice && cbRef.current.onNotice(msg);
        else if (msg.type === 'API_KEY_CREATED') cbRef.current.onApiKey && cbRef.current.onApiKey(msg);
      };
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(retryTimer);
      if (socket) socket.close();
      setState(null);
    };
  }, [enabled]);

  const send = useCallback((action) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(action));
    }
  }, []);

  return { state, connected, send };
}
