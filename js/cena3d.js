// Cena 3D da garra hidráulica de papelão (Three.js).
// O Three.js vem de vendor/three.min.js (local, sem internet), que define window.THREE e window.OrbitControls.
// É um script comum, então funciona até abrindo o index.html direto do disco (file://).
(async () => {
  'use strict';
  const { THREE, OrbitControls } = window;
  if (!THREE || !OrbitControls) throw new Error('vendor/three.min.js não carregou');

  const host = document.getElementById('cena3d');
  const sim = window.hydroSim;
  const deg = THREE.MathUtils.degToRad;
  const reduzMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const relogio = new THREE.Clock();

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch (e) {
    document.getElementById('cena3d-erro').hidden = false;
    throw e;
  }
  window.cena3dPronta = true;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.domElement.setAttribute('role', 'img');
  renderer.domElement.setAttribute('aria-label',
    'Modelo 3D da garra hidráulica de papelão. Arraste para girar e use a roda do mouse para aproximar.');
  host.appendChild(renderer.domElement);

  // ---------- Cena, câmera e controles ----------
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 0.5, 400);
  const CAM_INICIAL = new THREE.Vector3(54, 37, 71);
  const ALVO = new THREE.Vector3(4, 15, 4);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.copy(ALVO);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.minDistance = 18;
  controls.maxDistance = 95;
  controls.maxPolarAngle = deg(88);

  // Em telas estreitas (retrato), afasta a câmera para o modelo inteiro caber na largura.
  function vistaInicial() {
    const aspecto = (host.clientWidth || 1) / (host.clientHeight || 1);
    const retrato = aspecto < 1;
    const miniatura = aspecto > 2;   // miniatura larga e baixa (celular): modelo inteiro, centralizado
    const afastar = retrato ? 0.75 / aspecto : miniatura ? 0.98 : 1;
    // No desktop o alvo fica à esquerda (o modelo aparece à direita, longe do título);
    // em retrato o alvo vai para o centro do modelo.
    const alvo = ALVO.clone();
    if (retrato) alvo.set(9, 11, 4);
    if (miniatura) alvo.set(7, 17, 5);
    camera.position.copy(CAM_INICIAL).sub(ALVO).multiplyScalar(afastar).add(alvo);
    controls.target.copy(alvo);
  }
  document.getElementById('btn-vista').addEventListener('click', vistaInicial);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7f99, 1.6));
  const sol = new THREE.DirectionalLight(0xffffff, 2.2);
  sol.position.set(18, 36, 24);
  sol.castShadow = true;
  sol.shadow.mapSize.set(2048, 2048);
  Object.assign(sol.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 110 });
  sol.shadow.bias = -0.0005;
  scene.add(sol);

  const chao = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), new THREE.ShadowMaterial({ opacity: 0.28 }));
  chao.rotation.x = -Math.PI / 2;
  chao.receiveShadow = true;
  scene.add(chao);

  // Cores do tema (CSS): braço A e braço B. O fundo é o da página (canvas transparente).
  function coresDoTema() {
    const css = getComputedStyle(document.documentElement);
    const ler = (v, padrao) => new THREE.Color(css.getPropertyValue(v).trim() || padrao);
    return { a: ler('--a', '#7cc4ff'), b: ler('--b', '#6ee7b7'), destaque: ler('--destaque', '#ffc845') };
  }
  let tema = coresDoTema();

  // ---------- Materiais ----------
  const papelao = new THREE.MeshStandardMaterial({ color: 0x9eeaf7, roughness: 0.85 });
  const papelaoEsc = new THREE.MeshStandardMaterial({ color: 0x7fdcef, roughness: 0.85 });
  const contorno = new THREE.LineBasicMaterial({ color: 0x1f6f80, transparent: true, opacity: 0.5 });
  const latao = new THREE.MeshStandardMaterial({ color: 0xc9a227, metalness: 0.8, roughness: 0.35 });
  const vidro = new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.3, roughness: 0.1, depthWrite: false });
  // Fluido de cada braço: 'a' (seringa 1) e 'b' (seringa 2). Mesma cor na interface, nas seringas e nas mangueiras.
  const fluidos = { a: [], b: [] };
  const matFluido = (braco) => {
    const m = new THREE.MeshStandardMaterial({ color: tema[braco], transparent: true, opacity: 0.85, emissive: tema[braco], emissiveIntensity: 0.25 });
    fluidos[braco].push(m);
    return m;
  };
  const borracha = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.6 });
  const plastico = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.4 });
  const motorMat = () => new THREE.MeshStandardMaterial({ color: 0xffc845, roughness: 0.5, emissive: 0xffa400, emissiveIntensity: 0 });

  // ---------- Peças de papelão ----------
  function solido(geo, mat = papelao) {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = m.receiveShadow = true;
    m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 25), contorno));
    return m;
  }

  // Placa com pontas arredondadas, de 0 até "comp" no eixo X local.
  function placa(comp, larg, esp = 0.45, mat = papelao) {
    const r = larg / 2, s = new THREE.Shape();
    s.moveTo(0, -r);
    s.lineTo(comp, -r);
    s.absarc(comp, 0, r, -Math.PI / 2, Math.PI / 2, false);
    s.lineTo(0, r);
    s.absarc(0, 0, r, Math.PI / 2, Math.PI * 1.5, false);
    const g = new THREE.ExtrudeGeometry(s, { depth: esp, bevelEnabled: false, curveSegments: 20 });
    g.translate(0, 0, -esp / 2);
    return solido(g, mat);
  }

  // Cria duas cópias espelhadas em ±z.
  function par(grupo, criar, z) {
    for (const lado of [-1, 1]) {
      const o = criar();
      o.position.z = lado * z;
      grupo.add(o);
    }
  }

  // Eixo de latão atravessando a articulação, com as cabeças dos parafusos.
  function eixo(grupo, metade, x = 0, y = 0) {
    const e = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, metade * 2, 12), latao);
    e.rotation.x = Math.PI / 2;
    e.position.set(x, y, 0);
    grupo.add(e);
    for (const lado of [-1, 1]) {
      const p = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.25, 16), latao);
      p.rotation.x = Math.PI / 2;
      p.position.set(x, y, lado * metade);
      p.castShadow = true;
      grupo.add(p);
    }
  }

  // Mandíbula serrilhada. lado = -1 (esquerda) ou 1 (direita).
  function mandibula(lado) {
    const pts = [[0.6, 0.5], [-0.8, 0.4], [-2.0, -2.6], [-1.5, -5.3], [-0.2, -6.1]];
    const dentes = 6;
    for (let i = 0; i <= dentes * 2; i++) {
      const t = i / (dentes * 2);
      const y = -5.7 + t * 4.6;
      const x = -0.35 + t * 0.6 + (i % 2 ? 0.5 : 0);
      pts.push([x, y]);
    }
    pts.push([0.9, -0.4]);
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(-x * lado, y)));
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.55, bevelEnabled: false });
    g.translate(0, 0, -0.275);
    return solido(g);
  }

  // ---------- Estrutura da garra ----------
  const robo = new THREE.Group();
  scene.add(robo);

  const base = solido(new THREE.BoxGeometry(13, 4, 13));
  base.position.y = 2;
  robo.add(base);

  const giro = new THREE.Group();          // base giratória (manual)
  giro.position.y = 4;
  giro.rotation.y = deg(-8);
  robo.add(giro);

  const prato = solido(new THREE.BoxGeometry(9, 1.2, 9), papelaoEsc);
  prato.position.y = 0.6;
  giro.add(prato);
  const bloco = solido(new THREE.BoxGeometry(4, 2.4, 3.6));
  bloco.position.y = 2.4;
  giro.add(bloco);

  const OMBRO_Y = 13;
  par(giro, () => { const p = placa(OMBRO_Y - 2, 3.2); p.rotation.z = Math.PI / 2; p.position.y = 2; return p; }, 2.2);

  const suporte1 = solido(new THREE.BoxGeometry(1.4, 1, 1.4), papelaoEsc);  // apoio da seringa 1
  suporte1.position.set(3.6, 1.7, 0);
  giro.add(suporte1);

  // Ombro: braço auxiliar (seringa 1)
  const ombro = new THREE.Group();
  ombro.position.y = OMBRO_Y;
  giro.add(ombro);
  par(ombro, () => placa(14, 2.6), 1.6);
  eixo(ombro, 2.6);
  const suporte2 = solido(new THREE.BoxGeometry(1.2, 1.2, 2.75), papelaoEsc);  // apoio da seringa 2
  suporte2.position.set(4, 1.0, 0);
  ombro.add(suporte2);
  eixo(ombro, 1.85, 6, -0.9);              // pino onde a seringa 1 empurra

  // Cotovelo: braço com a garra (seringa 2)
  const cotovelo = new THREE.Group();
  cotovelo.position.x = 14;
  ombro.add(cotovelo);
  par(cotovelo, () => { const p = placa(14.5, 2.2); p.position.x = -2.5; return p; }, 0.95);
  eixo(cotovelo, 2.0);
  eixo(cotovelo, 1.2, -2.2, 0.9);          // alavanca onde a seringa 2 empurra

  // Punho: mantém a garra apontando para baixo
  const punho = new THREE.Group();
  punho.position.x = 12;
  cotovelo.add(punho);
  eixo(punho, 1.2);
  par(punho, () => { const p = placa(2.4, 1.8); p.rotation.z = -Math.PI / 2; return p; }, 0.45);
  const palma = solido(new THREE.BoxGeometry(3.8, 1.2, 2.2), papelaoEsc);
  palma.position.y = -2.3;
  punho.add(palma);

  const ABERTURA = deg(10);                // garra manual: fica entreaberta
  for (const lado of [-1, 1]) {
    const m = mandibula(lado);
    m.position.set(lado * 1.2, -2.8, 0);
    m.scale.set(0.85, 0.75, 1);
    m.rotation.z = lado * ABERTURA;
    punho.add(m);
  }
  eixo(punho, 0.6, -1.2, -2.8);
  eixo(punho, 0.6, 1.2, -2.8);

  // ---------- Seringas ----------
  const EIXO_Y = new THREE.Vector3(0, 1, 0);

  function criarSeringa(raio, cor) {
    const g = new THREE.Group();
    const cil = (r, mat) => {
      const geo = new THREE.CylinderGeometry(r, r, 1, 24);
      geo.translate(0, 0.5, 0);
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      g.add(m);
      return m;
    };
    const corpo = cil(raio, vidro);
    const liquido = cil(raio * 0.82, matFluido(cor));   // cor = 'a' ou 'b'
    const bico = cil(raio * 0.3, plastico);
    const embolo = cil(raio * 0.86, borracha);
    const haste = cil(raio * 0.32, plastico);
    const aba = new THREE.Mesh(new THREE.BoxGeometry(raio * 4.2, 0.18, raio * 2.2), plastico);
    const polegar = new THREE.Mesh(new THREE.CylinderGeometry(raio * 1.3, raio * 1.3, 0.2, 24), plastico);
    g.add(aba, polegar);
    bico.position.y = -0.7;
    bico.scale.y = 0.7;
    embolo.scale.y = 0.35;
    return {
      g, raio,
      // barril = comprimento do corpo; cabeca = posição do êmbolo; ponta = fim da haste
      ajustar(barril, cabeca, ponta) {
        corpo.scale.y = barril;
        aba.position.y = barril;
        liquido.scale.y = Math.max(cabeca, 0.01);
        embolo.position.y = cabeca;
        haste.position.y = cabeca;
        haste.scale.y = Math.max(ponta - cabeca, 0.01);
        polegar.position.y = ponta;
      },
      bicoMundo() { return new THREE.Vector3(0, -0.7, 0).applyMatrix4(g.matrixWorld); },
      direcaoMundo() { return EIXO_Y.clone().applyQuaternion(g.getWorldQuaternion(new THREE.Quaternion())); }
    };
  }

  // Seringa "escrava": presa em A (bico), a haste empurra o ponto B.
  function criarAtuador(raio, ancoraA, ancoraB, cor) {
    const s = criarSeringa(raio, cor);
    s.cor = cor;
    scene.add(s.g);
    const A = new THREE.Vector3(), B = new THREE.Vector3();
    return Object.assign(s, {
      distancia() {
        ancoraA.getWorldPosition(A);
        ancoraB.getWorldPosition(B);
        return A.distanceTo(B);
      },
      calibrar(dMin, dMax) {
        this.haste = dMin - 0.5;
        this.barril = dMax - dMin + 1.1;
        this.cabMin = 0.5;
        this.cabMax = dMax - dMin + 0.5;
      },
      atualizar() {
        const d = this.distancia();
        s.g.position.copy(A);
        s.g.quaternion.setFromUnitVectors(EIXO_Y, B.clone().sub(A).normalize());
        this.cabeca = d - this.haste;
        s.ajustar(this.barril, this.cabeca, d);
        s.g.updateMatrixWorld(true);
      }
    });
  }

  const a1 = new THREE.Object3D(); a1.position.set(3.6, 2.2, 0); giro.add(a1);
  const b1 = new THREE.Object3D(); b1.position.set(6, -0.9, 0); ombro.add(b1);
  const a2 = new THREE.Object3D(); a2.position.set(4, 1.6, 0); ombro.add(a2);
  const b2 = new THREE.Object3D(); b2.position.set(-2.2, 0.9, 0); cotovelo.add(b2);

  const atuador1 = criarAtuador(0.62, a1, b1, 'a');
  const atuador2 = criarAtuador(0.5, a2, b2, 'b');

  function pose(aux, braco) {
    const e1 = deg(10 + 50 * aux / 100);           // faixas limitadas: a garra nunca toca a mesa
    const e2 = -deg(80 - 60 * braco / 100);
    ombro.rotation.z = e1;
    cotovelo.rotation.z = e2;
    punho.rotation.z = -(e1 + e2);
    robo.updateMatrixWorld(true);
  }

  // Mede o curso real de cada seringa nos extremos dos braços.
  function faixa(atuador, varrer) {
    let min = Infinity, max = -Infinity;
    for (let v = 0; v <= 100; v += 5) {
      varrer(v);
      const d = atuador.distancia();
      min = Math.min(min, d);
      max = Math.max(max, d);
    }
    atuador.calibrar(min, max);
  }
  faixa(atuador1, v => pose(v, 50));
  faixa(atuador2, v => pose(50, v));

  // Seringas "mestras" na mesa, empurradas pelos motores (L298N).
  function criarMestra(raio, escrava, z) {
    const s = criarSeringa(raio, escrava.cor);
    s.g.position.set(13, raio * 2.2, z);
    s.g.rotation.z = -Math.PI / 2;               // deitada, apontando para +x
    scene.add(s.g);
    const hasteM = escrava.barril + 0.4;
    const somaCabecas = escrava.cabMin + escrava.cabMax;
    const pontaMax = escrava.cabMax + hasteM;
    const motor = new THREE.Mesh(new THREE.BoxGeometry(raio * 3, 2.2, raio * 3), motorMat());
    motor.position.y = pontaMax + 2.0;
    motor.castShadow = true;
    const fuso = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 1, 8), latao);
    fuso.geometry.translate(0, 0.5, 0);
    const carro = new THREE.Mesh(new THREE.BoxGeometry(raio * 2.6, 0.5, raio * 2.6), borracha);
    s.g.add(motor, fuso, carro);
    return Object.assign(s, {
      motor,
      atualizar() {
        const cab = THREE.MathUtils.clamp(somaCabecas - escrava.cabeca, escrava.cabMin, escrava.cabMax);
        const ponta = cab + hasteM;
        s.ajustar(escrava.barril, cab, ponta);
        carro.position.y = ponta + 0.35;
        fuso.position.y = ponta + 0.6;
        fuso.scale.y = motor.position.y - 1.1 - (ponta + 0.6);
        s.g.updateMatrixWorld(true);
      }
    });
  }

  pose(sim.aux, sim.braco);
  atuador1.atualizar();
  atuador2.atualizar();
  const mestra1 = criarMestra(0.62, atuador1, 9);
  const mestra2 = criarMestra(0.5, atuador2, 12);

  // ---------- Mangueiras ----------
  // Parada, a mangueira tem cor lisa. Com o motor ligado ganha faixas claras;
  // deslocá-las mostra o fluido andando pelo tubo.
  function texturaFluxo(cor, listras = true) {
    const c = document.createElement('canvas');
    c.width = 128;
    c.height = 8;
    const g = c.getContext('2d');
    g.fillStyle = '#' + cor.getHexString();
    g.fillRect(0, 0, 128, 8);
    g.fillStyle = 'rgba(255,255,255,0.55)';
    if (listras) for (let x = 0; x < 128; x += 32) g.fillRect(x, 0, 9, 8);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  const mangueiras = [[atuador1, mestra1, 'aux'], [atuador2, mestra2, 'braco']].map(([escrava, mestra, motor]) => {
    const lisa = texturaFluxo(tema[escrava.cor], false);
    const listras = texturaFluxo(tema[escrava.cor]);
    const mat = new THREE.MeshStandardMaterial({
      map: lisa, transparent: true, opacity: 0.8,
      roughness: 0.3, depthWrite: false
    });
    const m = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    scene.add(m);
    return { m, lisa, listras, escrava, mestra, motor, cabecaAnterior: escrava.cabeca, sentido: 0 };
  });

  // Medidas da caixa da base (13 x 4 x 13, centrada na origem).
  const BASE_MEIA = 6.5, BASE_ALTURA = 4;
  const V = (x, y, z) => new THREE.Vector3(x, y, z);

  function atualizarMangueiras() {
    mangueiras.forEach((h, i) => {
      const p0 = h.escrava.bicoMundo(), d0 = h.escrava.direcaoMundo();
      const p3 = h.mestra.bicoMundo(), d3 = h.mestra.direcaoMundo();
      const x = THREE.MathUtils.clamp(p0.x, -4, 4) + i * 0.7;   // uma ao lado da outra
      const saida = p0.clone().addScaledVector(d0, -0.35);
      const pts = [p0, saida, V(saida.x, saida.y, saida.z + 1.6)];
      if (p0.y > 9) pts.push(V((saida.x + x) / 2, (p0.y + 6) / 2, 4.2));       // descendo do braço
      pts.push(
        V(x, 5.7, 5.4),                                   // sobre o prato, indo para a frente
        V(x, BASE_ALTURA + 0.35, BASE_MEIA + 0.45),       // passa por cima da borda
        V(x, BASE_ALTURA - 1.2, BASE_MEIA + 0.6),         // desce rente à face da frente
        V(x + 0.6, 0.25, BASE_MEIA + 1.6),                // chega à mesa
        p3.clone().addScaledVector(d3, -1.6),
        p3
      );
      const curva = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      h.m.geometry.dispose();
      h.m.geometry = new THREE.TubeGeometry(curva, 90, 0.18, 8);
      h.listras.repeat.set(curva.getLength() / 1.6, 1);
      // O tubo começa na seringa do braço (u = 0). Fluido indo para ela quando o êmbolo avança.
      const delta = h.escrava.cabeca - h.cabecaAnterior;
      if (Math.abs(delta) > 1e-4) h.sentido = Math.sign(delta);
      h.cabecaAnterior = h.escrava.cabeca;
    });
  }

  function aplicarTema() {
    tema = coresDoTema();
    for (const braco of ['a', 'b']) {
      for (const m of fluidos[braco]) {
        m.color.copy(tema[braco]);
        m.emissive.copy(tema[braco]);
      }
    }
    for (const h of mangueiras) {
      const usandoListras = h.m.material.map === h.listras;
      const nova = texturaFluxo(tema[h.escrava.cor]);
      nova.repeat.copy(h.listras.repeat);
      nova.offset.copy(h.listras.offset);
      h.listras.dispose();
      h.lisa.dispose();
      h.listras = nova;
      h.lisa = texturaFluxo(tema[h.escrava.cor], false);
      h.m.material.map = usandoListras ? h.listras : h.lisa;
    }
  }
  new MutationObserver(aplicarTema).observe(document.documentElement, { attributes: true, attributeFilter: ['data-tema'] });

  // ---------- Montagem peça por peça (abertura) ----------
  const pecas = [];
  robo.traverse((o) => { if (o.isMesh && !o.parent.isMesh) pecas.push(o); });
  for (const s of [atuador1, atuador2, mestra1, mestra2]) pecas.push(s.g);
  for (const h of mangueiras) pecas.push(h.m);

  const montagem = { inicio: 0, total: 1.5, peca: 0.35, ativa: !reduzMovimento };
  const originais = pecas.map((p) => ({ escala: p.scale.clone(), y: p.position.y }));
  const voltar = (x) => 1 + 2.2 * Math.pow(x - 1, 3) + 1.2 * Math.pow(x - 1, 2);   // easeOutBack

  function animarMontagem(t) {
    if (!montagem.ativa) return;
    const passado = t - montagem.inicio;
    pecas.forEach((p, i) => {
      const atraso = (i / pecas.length) * (montagem.total - montagem.peca);
      const k = THREE.MathUtils.clamp((passado - atraso) / montagem.peca, 0, 1);
      const e = k === 0 ? 0.0001 : voltar(k);
      p.scale.copy(originais[i].escala).multiplyScalar(Math.max(e, 0.0001));
      p.position.y = originais[i].y + (1 - Math.min(k * 1.4, 1)) * 2.5;
    });
    if (passado > montagem.total + 0.05) {
      pecas.forEach((p, i) => { p.scale.copy(originais[i].escala); p.position.y = originais[i].y; });
      montagem.ativa = false;
      ultimo = '';   // recalcula a pose caso os braços tenham mudado durante a montagem
    }
  }

  // ---------- Laço de animação ----------
  let ultimo = '';
  function atualizarRobo() {
    pose(sim.aux, sim.braco);
    atuador1.atualizar();
    atuador2.atualizar();
    mestra1.atualizar();
    mestra2.atualizar();
    atualizarMangueiras();
  }

  // No celular a cena fica numa aba escondida (tamanho 0): enquadra ao aparecer pela primeira vez.
  let enquadrada = false;
  function redimensionar() {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    if (!enquadrada) {
      enquadrada = true;
      vistaInicial();
    }
  }
  new ResizeObserver(redimensionar).observe(host);
  redimensionar();

  function quadro() {
    requestAnimationFrame(quadro);
    const dt = Math.min(relogio.getDelta(), 0.1);
    const t = relogio.elapsedTime;
    animarMontagem(t);
    const chave = sim.aux.toFixed(2) + '|' + sim.braco.toFixed(2);
    if (chave !== ultimo) {
      ultimo = chave;
      if (!montagem.ativa) atualizarRobo();
    }
    const ativo = sim.ativo || '';
    mestra1.motor.material.emissiveIntensity = ativo.startsWith('aux') ? 0.5 : 0;
    mestra2.motor.material.emissiveIntensity = ativo.startsWith('braco') ? 0.5 : 0;
    // Fluxo no tubo só enquanto o motor daquele braço está ligado, no sentido do movimento.
    for (const h of mangueiras) {
      const ligado = ativo.startsWith(h.motor);
      h.m.material.map = ligado ? h.listras : h.lisa;
      if (ligado) h.listras.offset.x += h.sentido * dt * 2.2;
    }
    controls.update();
    renderer.render(scene, camera);
  }
  montagem.inicio = relogio.getElapsedTime();
  quadro();
  window.dispatchEvent(new Event('hydro:cena-pronta'));
})().catch(erro => {
  console.error('Falha ao carregar a cena 3D:', erro);
  document.getElementById('cena3d-erro').hidden = false;
});
