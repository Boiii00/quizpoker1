/* ============================================================
   QuizPoker Net – PeerJS (WebRTC) Transport, kein Server nötig
   Host ist autoritativ (Engine läuft beim Host), Gäste senden
   Aktionen/Antworten und empfangen personalisierte States.
   ============================================================ */

const net = {
  peer: null,
  conn: null,              // Gast: Verbindung zum Host
  conns: new Map(),        // Host: peerId -> connection (conn.playerId wird beim Join gesetzt)
  connsByPlayer: new Map(), // Host: playerId -> aktuelle connection (fuer Rejoin-Zuordnung)
  isHost: false,
  onMessage: null,         // (data, conn) => {}
  onDisconnect: null,      // (conn) => {}

  _available() { return typeof Peer !== 'undefined'; },

  /* Host: eigene Peer-ID fest vergeben = Lobby-Code in der ID */
  initHost(code, onReady, onError) {
    if (!this._available()) { onError && onError(new Error('PeerJS nicht geladen')); return; }
    this.isHost = true;
    this.peer = new Peer('quizpokerparty-' + code);
    this.peer.on('open', (id) => { onReady && onReady(id); });
    this.peer.on('connection', (conn) => {
      this.conns.set(conn.peer, conn);
      conn.on('data', (d) => { if (this.onMessage) this.onMessage(d, conn); });
      conn.on('close', () => {
        this.conns.delete(conn.peer);
        if (this.onDisconnect) this.onDisconnect(conn);
      });
    });
    this.peer.on('error', (e) => { onError && onError(e); });
  },

  /* Gast: mit Host über dessen Lobby-Code verbinden */
  connectToHost(code, onOpen, onError) {
    if (!this._available()) { onError && onError(new Error('PeerJS nicht geladen')); return; }
    this.isHost = false;
    this.peer = new Peer();
    this.peer.on('open', () => {
      const conn = this.peer.connect('quizpokerparty-' + code, { reliable: true });
      this.conn = conn;
      conn.on('open', () => { onOpen && onOpen(); });
      conn.on('data', (d) => { if (this.onMessage) this.onMessage(d, conn); });
      conn.on('close', () => { if (this.onDisconnect) this.onDisconnect(conn); });
      conn.on('error', (e) => { onError && onError(e); });
    });
    this.peer.on('error', (e) => { onError && onError(e); });
  },

  sendToHost(data) {
    try { if (this.conn && this.conn.open) this.conn.send(data); } catch (e) { /* Verbindung weg */ }
  },

  sendTo(conn, data) {
    try { if (conn && conn.open) conn.send(data); } catch (e) { /* Verbindung weg */ }
  },

  broadcast(data) {
    this.conns.forEach((conn) => this.sendTo(conn, data));
  },

  destroy() {
    try { if (this.peer) this.peer.destroy(); } catch (e) { /* ignorieren */ }
    this.peer = null; this.conn = null; this.conns.clear(); this.connsByPlayer.clear(); this.isHost = false;
  }
};

if (typeof window !== 'undefined') window.net = net;
