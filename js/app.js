// Controle da garra hidráulica (ESP32 + ponte H L298N).
// Envio ao ESP32: js/esp32.js. Sons: js/sons.js. Modelo 3D: js/cena3d.js.
'use strict';

// ---------- Estado ----------
// A cena 3D lê window.hydroSim a cada quadro.
const sim = {
  aux: 50,      // seringa 1: 0% a 100% (braço auxiliar), estimado pelo tempo
  braco: 50,    // seringa 2: 0% a 100% (braço com a garra), estimado pelo tempo
  ativo: null,  // comando em execução, ex.: 'aux_subir'
  wifi: true    // true = envia os comandos HTTP ao ESP32
};
window.hydroSim = sim;

const MOTORES = ['aux', 'braco'];
const NOMES = { aux: 'Braço auxiliar', braco: 'Braço da garra' };
const TECLAS = { w: 'aux_subir', s: 'aux_descer', arrowup: 'braco_subir', arrowdown: 'braco_descer' };
const PAUSA_ENTRE_PASSOS = 250; // ms entre um movimento automático e o próximo
const MAX_LINHAS_TERMINAL = 8;

const TEMPO_PADRAO = 100 / 54; // s de 0% a 100% (o 0,9% por quadro original, a 60 fps)
const SENTIDOS = { subir: 'Subir', descer: 'Descer' };
const MAX_REENVIOS_PARAR = 3;
const CONFIG_PADRAO = {
  // Tempo de ponta a ponta de cada motor em cada sentido (com carga, subir e descer costumam diferir).
  tempos: {
    aux: { subir: TEMPO_PADRAO, descer: TEMPO_PADRAO },
    braco: { subir: TEMPO_PADRAO, descer: TEMPO_PADRAO }
  },
  posicoes: {
    pegar: { aux: 25, braco: 15 },
    soltar: { aux: 60, braco: 55 },
    recolher: { aux: 85, braco: 90 }
  }
};
const NOMES_POSICOES = { pegar: 'Pegar', soltar: 'Soltar', recolher: 'Recolher' };

const reduzMovimento = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (id) => document.getElementById(id);
const limitar = (v, min, max) => Math.min(max, Math.max(min, v));

// ---------- Armazenamento local ----------
function ler(chave, padrao) {
  try {
    const valor = JSON.parse(localStorage.getItem(chave));
    return valor ?? padrao;
  } catch {
    return padrao;
  }
}

function salvar(chave, valor) {
  localStorage.setItem(chave, JSON.stringify(valor));
}

const salvo = ler('hydro-config', {});
// Versão anterior guardava uma velocidade única em % por segundo: vira o mesmo tempo para todos.
const tempoAntigo = Number(salvo.velocidade) > 0 ? 100 / Number(salvo.velocidade) : null;
const tempos = structuredClone(CONFIG_PADRAO.tempos);
for (const motor of Object.keys(tempos)) {
  for (const sentido of Object.keys(SENTIDOS)) {
    const t = Number(salvo.tempos?.[motor]?.[sentido]) || tempoAntigo;
    if (t > 0) tempos[motor][sentido] = t;
  }
}
const config = {
  tempos,
  posicoes: { ...structuredClone(CONFIG_PADRAO.posicoes), ...(salvo.posicoes || {}) }
};
const salvarConfig = () => salvar('hydro-config', config);

// ---------- Utilidades ----------
function vibrar() {
  if (navigator.vibrate) navigator.vibrate(10);
}

function partes(cmd) {
  const [motor, sentido] = cmd.split('_');
  return { motor, sentido };
}

function noFimDeCurso(motor, sentido) {
  return (sentido === 'subir' && sim[motor] >= 100) || (sentido === 'descer' && sim[motor] <= 0);
}

// ---------- Motores ----------
// automatico: { motor, alvo } enquanto um movimento até uma posição alvo está em curso.
let automatico = null;
let reenviosParar = 0; // quantas vezes o 'parar' já foi reenviado por falta de resposta
let fila = [];
let rotuloFila = '';

function iniciar(cmd) {
  if (sim.ativo === cmd) return;
  const { motor, sentido } = partes(cmd);
  if (noFimDeCurso(motor, sentido)) return;
  reenviosParar = 0;
  sim.ativo = cmd;
  hydroESP32.enviar(cmd);
  hydroSons.motor(true);
  gravador.marcar();
  atualizarEstados();
}

function parar() {
  if (!sim.ativo) return;
  const motor = partes(sim.ativo).motor;
  sim.ativo = null;
  sincronizarSlider(motor);
  hydroESP32.enviar('parar');
  hydroSons.motor(false);
  gravador.marcar();
  atualizarEstados();
}

// O slider de alvo volta a mostrar onde o braço parou.
function sincronizarSlider(motor) {
  const slider = $(`alvo-${motor}`);
  if (document.activeElement === slider) return;
  slider.value = Math.round(sim[motor]);
  $(`alvo-${motor}-valor`).textContent = `${slider.value}%`;
}

// Botão de emergência: cancela tudo e manda 'parar' mesmo se nada parecer ligado.
function pararTudo() {
  fila = [];
  rotuloFila = '';
  automatico = null;
  reenviosParar = 0;
  if (sim.ativo) {
    parar();
  } else {
    hydroESP32.enviar('parar');
    atualizarEstados();
  }
  hydroSons.clique();
  vibrar();
  atualizarSequenciaInfo();
  linhaSistema('Parar tudo.');
}

// Interrompe qualquer movimento automático (posições, slider, reprodução).
function cancelarAutomatico() {
  fila = [];
  rotuloFila = '';
  if (automatico) {
    automatico = null;
    parar();
  }
  atualizarSequenciaInfo();
}

// Leva os braços às posições da fila, um motor de cada vez.
function executarFila() {
  while (fila.length) {
    const passo = fila.shift();
    if (Math.abs(sim[passo.motor] - passo.alvo) < 0.5) continue;
    automatico = passo;
    iniciar(`${passo.motor}_${passo.alvo > sim[passo.motor] ? 'subir' : 'descer'}`);
    marcarAlvo(passo.motor, passo.alvo);
    atualizarSequenciaInfo();
    return;
  }
  automatico = null;
  rotuloFila = '';
  atualizarSequenciaInfo();
}

function irPara(passos, rotulo = '') {
  cancelarAutomatico();
  fila = passos.map((p) => ({ motor: p.motor, alvo: limitar(Math.round(p.alvo), 0, 100) }));
  rotuloFila = rotulo;
  executarFila();
}

function irParaPosicao(nome) {
  const p = config.posicoes[nome];
  irPara([{ motor: 'aux', alvo: p.aux }, { motor: 'braco', alvo: p.braco }], NOMES_POSICOES[nome]);
}

// ---------- Botões de segurar, sliders e atalhos ----------
function ligarBotoesMotor() {
  document.querySelectorAll('.btn-motor').forEach((btn) => {
    const cmd = btn.dataset.cmd;
    const comecar = () => {
      cancelarAutomatico();
      hydroSons.clique();
      vibrar();
      iniciar(cmd);
    };
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || btn.disabled) return;
      btn.setPointerCapture(e.pointerId);
      comecar();
    });
    btn.addEventListener('pointerup', parar);
    btn.addEventListener('pointercancel', parar);
    btn.addEventListener('lostpointercapture', parar);
    btn.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) {
        e.preventDefault();
        e.stopPropagation();
        comecar();
      }
    });
    btn.addEventListener('keyup', (e) => {
      if (e.key === ' ' || e.key === 'Enter') parar();
    });
    btn.addEventListener('blur', () => { if (!automatico) parar(); });
    btn.addEventListener('contextmenu', (e) => e.preventDefault());
  });
  window.addEventListener('blur', () => { if (!automatico) parar(); });
}

function ligarSliders() {
  document.querySelectorAll('.alvo-slider').forEach((slider) => {
    const motor = slider.dataset.motor;
    slider.addEventListener('input', () => {
      $(`alvo-${motor}-valor`).textContent = `${slider.value}%`;
      marcarAlvo(motor, Number(slider.value));
    });
    // 'change' dispara ao soltar o slider (ou a cada tecla): aí o braço começa a andar.
    slider.addEventListener('change', () => {
      hydroSons.clique();
      vibrar();
      irPara([{ motor, alvo: Number(slider.value) }], `Alvo ${NOMES[motor].toLowerCase()}`);
    });
  });
}

function ligarAtalhos() {
  const digitando = (e) => e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]');
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.repeat) {
      pararTudo();
      return;
    }
    if (digitando(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    const tecla = e.key.toLowerCase();
    if (TECLAS[tecla]) {
      e.preventDefault();
      if (!e.repeat) {
        cancelarAutomatico();
        iniciar(TECLAS[tecla]);
      }
    } else if (tecla === 'c' && !e.repeat) {
      centralizarEstimativa();
    }
  });
  window.addEventListener('keyup', (e) => {
    const cmd = TECLAS[e.key.toLowerCase()];
    if (cmd && sim.ativo === cmd && !automatico) parar();
  });
}

// Marca os dois braços como 50% sem mover os motores (como o "Centralizar" original).
function centralizarEstimativa() {
  cancelarAutomatico();
  parar();
  sim.aux = 50;
  sim.braco = 50;
  MOTORES.forEach(sincronizarSlider);
  linhaSistema('Estimativa centralizada em 50%.');
}

// ---------- Manômetros ----------
const ARCO = { cx: 100, cy: 98, r: 76, inicio: -120, fim: 120 }; // graus, 0 = para cima

function pontoNoArco(angulo, raio) {
  const a = (angulo * Math.PI) / 180;
  return [ARCO.cx + raio * Math.sin(a), ARCO.cy - raio * Math.cos(a)];
}

const anguloDe = (v) => ARCO.inicio + ((ARCO.fim - ARCO.inicio) * v) / 100;

function montarManometro(svg) {
  const [x0, y0] = pontoNoArco(ARCO.inicio, ARCO.r);
  const [x1, y1] = pontoNoArco(ARCO.fim, ARCO.r);
  const arco = `M ${x0.toFixed(2)} ${y0.toFixed(2)} A ${ARCO.r} ${ARCO.r} 0 1 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  let marcas = '';
  for (let v = 0; v <= 100; v += 10) {
    const maior = v % 50 === 0;
    const [a1, b1] = pontoNoArco(anguloDe(v), ARCO.r - 7);
    const [a2, b2] = pontoNoArco(anguloDe(v), ARCO.r - (maior ? 16 : 11));
    marcas += `<line class="${maior ? 'marca-maior' : 'marca'}" x1="${a1.toFixed(1)}" y1="${b1.toFixed(1)}" x2="${a2.toFixed(1)}" y2="${b2.toFixed(1)}"/>`;
  }
  let numeros = '';
  for (const v of [0, 100]) {
    const [nx, ny] = pontoNoArco(anguloDe(v), ARCO.r - 28);
    numeros += `<text class="escala" x="${nx.toFixed(1)}" y="${(ny + 4).toFixed(1)}">${v}</text>`;
  }
  svg.innerHTML = `
    <path class="arco-fundo" d="${arco}" pathLength="100"/>
    <path class="arco-limite" d="${arco}" pathLength="100" stroke-dasharray="5 90 5"/>
    <path class="arco-valor" d="${arco}" pathLength="100" stroke-dasharray="50 100"/>
    ${marcas}${numeros}
    <g class="alvo-marca" style="transform: rotate(0deg)" hidden>
      <path d="M ${ARCO.cx} ${ARCO.cy - ARCO.r - 3} l -5 -9 h 10 z"/>
    </g>
    <g class="ponteiro" style="transform: rotate(0deg)">
      <line x1="${ARCO.cx}" y1="${ARCO.cy + 10}" x2="${ARCO.cx}" y2="${ARCO.cy - ARCO.r + 18}"/>
      <circle cx="${ARCO.cx}" cy="${ARCO.cy}" r="6"/>
    </g>`;
}

const exibido = { aux: 50, braco: 50 };
const manometros = {};

function marcarAlvo(motor, alvo) {
  const m = manometros[motor];
  m.alvo.hidden = false;
  m.alvo.style.transform = `rotate(${anguloDe(alvo)}deg)`;
}

function esconderAlvoSeParado(motor) {
  const emAndamento = automatico && automatico.motor === motor;
  if (!emAndamento) manometros[motor].alvo.hidden = true;
}

// ---------- Estados na tela ----------
function textoEstado(motor) {
  if (sim.ativo && sim.ativo.startsWith(motor)) {
    return partes(sim.ativo).sentido === 'subir' ? 'Subindo' : 'Descendo';
  }
  if (sim[motor] >= 100 || sim[motor] <= 0) return 'Fim de curso';
  return 'Parado';
}

function atualizarEstados() {
  for (const motor of MOTORES) {
    $(`st-${motor}`).textContent = textoEstado(motor);
    const card = document.querySelector(`.braco[data-motor="${motor}"]`);
    const movendo = !!(sim.ativo && sim.ativo.startsWith(motor));
    card.classList.toggle('movendo', movendo);
    $(`st-${motor}`).dataset.movendo = movendo ? 'sim' : 'nao';
    document.querySelectorAll(`.btn-motor[data-cmd^="${motor}_"]`).forEach((b) => {
      b.classList.toggle('ativo', b.dataset.cmd === sim.ativo);
    });
    esconderAlvoSeParado(motor);
  }
  document.documentElement.dataset.movendo = sim.ativo ? 'sim' : 'nao';
}

// Fim de curso: alerta no card e botão do sentido bloqueado.
const limiteAnterior = { aux: '', braco: '' };
function atualizarLimites() {
  for (const motor of MOTORES) {
    const limite = sim[motor] >= 100 ? 'max' : sim[motor] <= 0 ? 'min' : '';
    if (limite === limiteAnterior[motor]) continue;
    limiteAnterior[motor] = limite;
    const card = document.querySelector(`.braco[data-motor="${motor}"]`);
    const aviso = $(`limite-${motor}`);
    if (limite) card.dataset.limite = limite;
    else delete card.dataset.limite;
    aviso.hidden = !limite;
    aviso.textContent = limite === 'max'
      ? 'No limite de 100%: só é possível descer.'
      : limite === 'min' ? 'No limite de 0%: só é possível subir.' : '';
    $(`btn-${motor}_subir`).disabled = limite === 'max';
    $(`btn-${motor}_descer`).disabled = limite === 'min';
    atualizarEstados();
  }
}

// ---------- Status do ESP32 e terminal ----------
const linhasPorId = new Map();
const NOMES_ESTADO_ESP = {
  aguardando: 'Aguardando',
  online: 'Online',
  offline: 'Offline',
  lento: 'Sem resposta',
  simulacao: 'Só simulação'
};

function definirEstadoEsp(estado) {
  const el = $('st-esp');
  el.dataset.estado = estado;
  el.textContent = NOMES_ESTADO_ESP[estado];
  const offline = estado === 'offline' || estado === 'lento';
  $('aviso-offline').hidden = !offline;
  $('aviso-ip').textContent = hydroESP32.ipAtual();
}

function hora() {
  return new Date().toLocaleTimeString('pt-BR', { hour12: false });
}

function adicionarLinha(linha) {
  const lista = $('log-box');
  lista.append(linha);
  while (lista.children.length > MAX_LINHAS_TERMINAL) lista.firstElementChild.remove();
}

function celula(classe, texto) {
  const s = document.createElement('span');
  s.className = classe;
  s.textContent = texto;
  return s;
}

function linhaSistema(texto) {
  const li = document.createElement('li');
  li.className = 'linha-sistema';
  li.append(celula('t-hora', hora()), celula('t-msg', texto));
  adicionarLinha(li);
}

// Se o 'parar' falhar ou demorar, envia de novo (o motor pode ter ficado ligado).
function reenviarParar(fase) {
  if (sim.ativo || reenviosParar >= MAX_REENVIOS_PARAR) return;
  reenviosParar++;
  linhaSistema(`Parar ${fase === 'falha' ? 'falhou' : 'sem resposta'}: reenviando (${reenviosParar}/${MAX_REENVIOS_PARAR}).`);
  setTimeout(() => { if (!sim.ativo) hydroESP32.enviar('parar'); }, 400);
}

window.addEventListener('hydro:requisicao', (e) => {
  const { id, rota, fase, ms } = e.detail;
  if (rota === 'parar') {
    if (fase === 'ok') reenviosParar = 0;
    else if (fase === 'falha' || fase === 'lento') reenviarParar(fase);
  }
  let li = linhasPorId.get(id);
  if (!li) {
    li = document.createElement('li');
    li.append(celula('t-hora', hora()), celula('t-metodo', 'GET'), celula('t-rota', `/${rota}`),
      celula('t-resultado', ''), celula('t-ms', ''));
    linhasPorId.set(id, li);
    adicionarLinha(li);
    if (linhasPorId.size > 40) linhasPorId.delete(linhasPorId.keys().next().value);
  }
  const resultado = li.querySelector('.t-resultado');
  const tempo = li.querySelector('.t-ms');
  li.dataset.fase = fase;
  switch (fase) {
    case 'simulacao':
      resultado.textContent = 'simulado';
      definirEstadoEsp('simulacao');
      break;
    case 'enviado':
      resultado.textContent = '…';
      break;
    case 'lento':
      resultado.textContent = 'aguardando';
      definirEstadoEsp('lento');
      break;
    case 'ok':
      resultado.textContent = 'ok';
      tempo.textContent = `${ms} ms`;
      $('st-latencia').textContent = `${ms} ms`;
      definirEstadoEsp('online');
      break;
    case 'falha':
      resultado.textContent = 'falha';
      tempo.textContent = `${ms} ms`;
      $('st-latencia').textContent = '—';
      definirEstadoEsp('offline');
      break;
  }
});

// ---------- Posições salvas ----------
function descreverPosicoes() {
  for (const nome of Object.keys(NOMES_POSICOES)) {
    const p = config.posicoes[nome];
    const btn = document.querySelector(`.btn-posicao[data-pos="${nome}"]`);
    btn.title = `Auxiliar ${p.aux}% · garra ${p.braco}%`;
  }
}

function montarEditorPosicoes() {
  const corpo = $('posicoes-tabela');
  corpo.replaceChildren();
  for (const nome of Object.keys(NOMES_POSICOES)) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = NOMES_POSICOES[nome];
    tr.append(th);
    for (const motor of MOTORES) {
      const td = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.max = '100';
      input.step = '1';
      input.value = config.posicoes[nome][motor];
      input.setAttribute('aria-label', `${NOMES_POSICOES[nome]}: ${NOMES[motor].toLowerCase()} em %`);
      input.addEventListener('change', () => {
        config.posicoes[nome][motor] = limitar(Math.round(Number(input.value) || 0), 0, 100);
        input.value = config.posicoes[nome][motor];
        salvarConfig();
        descreverPosicoes();
      });
      td.append(input);
      tr.append(td);
    }
    const td = document.createElement('td');
    const usar = document.createElement('button');
    usar.type = 'button';
    usar.className = 'botao-texto';
    usar.textContent = 'Usar atual';
    usar.setAttribute('aria-label', `Salvar a posição atual como ${NOMES_POSICOES[nome]}`);
    usar.addEventListener('click', () => {
      config.posicoes[nome] = { aux: Math.round(sim.aux), braco: Math.round(sim.braco) };
      salvarConfig();
      montarEditorPosicoes();
      descreverPosicoes();
      linhaSistema(`Posição "${NOMES_POSICOES[nome]}" salva.`);
    });
    td.append(usar);
    tr.append(td);
    corpo.append(tr);
  }
}

function montarCalibracao() {
  const corpo = $('calibracao-tabela');
  corpo.replaceChildren();
  for (const motor of MOTORES) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.scope = 'row';
    th.textContent = NOMES[motor];
    tr.append(th);
    for (const sentido of Object.keys(SENTIDOS)) {
      const td = document.createElement('td');
      const input = document.createElement('input');
      input.type = 'number';
      input.min = '0.3';
      input.max = '60';
      input.step = '0.05';
      input.inputMode = 'decimal';
      input.value = config.tempos[motor][sentido].toFixed(2);
      input.setAttribute('aria-label', `${NOMES[motor]}, ${SENTIDOS[sentido].toLowerCase()}: segundos de ponta a ponta`);
      input.addEventListener('change', () => {
        const t = limitar(Number(input.value.replace(',', '.')) || TEMPO_PADRAO, 0.3, 60);
        config.tempos[motor][sentido] = t;
        input.value = t.toFixed(2);
        salvarConfig();
      });
      td.append(input);
      tr.append(td);
    }
    corpo.append(tr);
  }
}

function ligarPosicoes() {
  document.querySelectorAll('.btn-posicao').forEach((btn) => {
    btn.addEventListener('click', () => {
      hydroSons.clique();
      vibrar();
      irParaPosicao(btn.dataset.pos);
      linhaSistema(`Indo para "${NOMES_POSICOES[btn.dataset.pos]}".`);
    });
  });
  const editar = $('btn-editar-pos');
  editar.addEventListener('click', () => {
    const abrir = $('posicoes-editor').hidden;
    $('posicoes-editor').hidden = !abrir;
    editar.setAttribute('aria-expanded', String(abrir));
    editar.textContent = abrir ? 'Fechar' : 'Editar';
  });
  montarCalibracao();
  montarEditorPosicoes();
  descreverPosicoes();
}

// ---------- Gravação de sequência ----------
// Grava as posições onde os braços param; ao reproduzir, leva os braços a cada uma, em ordem.
const gravador = {
  gravando: false,
  passos: ler('hydro-sequencia', []),
  marcar() {
    if (!this.gravando) return;
    const atual = { aux: Math.round(sim.aux), braco: Math.round(sim.braco) };
    const ultimo = this.passos[this.passos.length - 1];
    if (!ultimo || ultimo.aux !== atual.aux || ultimo.braco !== atual.braco) this.passos.push(atual);
    atualizarSequenciaInfo();
  }
};

function alternarGravacao() {
  hydroSons.clique();
  if (gravador.gravando) {
    gravador.marcar();
    gravador.gravando = false;
    salvar('hydro-sequencia', gravador.passos);
    linhaSistema(`Sequência gravada com ${gravador.passos.length} posições.`);
  } else {
    cancelarAutomatico();
    gravador.gravando = true;
    gravador.passos = [];
    gravador.marcar();
    linhaSistema('Gravando: mova os braços.');
  }
  $('btn-gravar').setAttribute('aria-pressed', String(gravador.gravando));
  atualizarSequenciaInfo();
}

function reproduzir() {
  hydroSons.clique();
  if (gravador.gravando) alternarGravacao();
  if (gravador.passos.length < 2) {
    linhaSistema('Grave pelo menos dois pontos antes de reproduzir.');
    return;
  }
  const passos = [];
  for (const p of gravador.passos) passos.push({ motor: 'aux', alvo: p.aux }, { motor: 'braco', alvo: p.braco });
  irPara(passos, 'Reproduzindo');
  linhaSistema('Reproduzindo sequência.');
}

function pararSequencia() {
  hydroSons.clique();
  if (gravador.gravando) alternarGravacao();
  cancelarAutomatico();
  parar();
}

function atualizarSequenciaInfo() {
  const info = $('seq-info');
  if (gravador.gravando) info.textContent = `Gravando · ${gravador.passos.length} pontos`;
  else if (rotuloFila === 'Reproduzindo') info.textContent = `Reproduzindo · faltam ${Math.ceil(fila.length / 2)}`;
  else if (gravador.passos.length) info.textContent = `${gravador.passos.length} pontos salvos`;
  else info.textContent = 'Nenhuma gravada';
  document.querySelector('.sequencia').dataset.gravando = gravador.gravando ? 'sim' : 'nao';
}

// ---------- Conexão, tema e som ----------
function alternarWifi() {
  sim.wifi = !sim.wifi;
  $('btn-wifi').setAttribute('aria-checked', String(sim.wifi));
  document.documentElement.dataset.conexao = sim.wifi ? 'ligada' : 'desligada';
  definirEstadoEsp(sim.wifi ? 'aguardando' : 'simulacao');
  linhaSistema(sim.wifi ? 'Envio HTTP para o ESP32 ativado.' : 'Modo offline: só simulação.');
}

function alternarTema() {
  const raiz = document.documentElement;
  const escuro = raiz.dataset.tema !== 'escuro';
  raiz.dataset.tema = escuro ? 'escuro' : 'claro';
  localStorage.setItem('hydro-theme', escuro ? 'dark' : 'light');
  atualizarBotaoTema();
}

function atualizarBotaoTema() {
  const escuro = document.documentElement.dataset.tema === 'escuro';
  $('theme-toggle').setAttribute('aria-label', escuro ? 'Ativar tema claro' : 'Ativar tema escuro');
}

function atualizarBotaoSom() {
  $('btn-som').setAttribute('aria-pressed', String(hydroSons.ligado));
}

// ---------- Abas do celular ----------
function ligarAbas() {
  const abas = document.querySelectorAll('.aba');
  abas.forEach((aba) => {
    aba.addEventListener('click', () => {
      document.body.dataset.aba = aba.dataset.aba;
      abas.forEach((a) => a.setAttribute('aria-current', String(a === aba)));
      window.scrollTo(0, 0);
    });
  });
}

// ---------- Laço principal ----------
let ultimoQuadro = performance.now();

function avancarSimulacao(dt) {
  if (!sim.ativo) return;
  const { motor, sentido } = partes(sim.ativo);
  const velocidade = 100 / config.tempos[motor][sentido]; // % por segundo
  const passo = velocidade * dt * (sentido === 'subir' ? 1 : -1);
  let valor = sim[motor] + passo;

  // Chegou à posição alvo de um movimento automático.
  if (automatico && automatico.motor === motor) {
    const chegou = sentido === 'subir' ? valor >= automatico.alvo : valor <= automatico.alvo;
    if (chegou) {
      sim[motor] = automatico.alvo;
      automatico = null;
      parar();
      setTimeout(() => { if (!sim.ativo) executarFila(); }, PAUSA_ENTRE_PASSOS);
      return;
    }
  }

  valor = limitar(valor, 0, 100);
  sim[motor] = valor;
  if ((valor === 100 && sentido === 'subir') || (valor === 0 && sentido === 'descer')) {
    automatico = null;
    fila = [];
    parar();
    linhaSistema(`${NOMES[motor]}: fim de curso (${valor}%).`);
  }
}

function atualizarManometros(dt) {
  // Interpolação suave: o número e o ponteiro seguem o valor sem pular.
  const k = 1 - Math.exp(-dt * 14);
  for (const motor of MOTORES) {
    exibido[motor] += (sim[motor] - exibido[motor]) * k;
    if (Math.abs(sim[motor] - exibido[motor]) < 0.05) exibido[motor] = sim[motor];
    const m = manometros[motor];
    m.ponteiro.style.transform = `rotate(${anguloDe(exibido[motor]).toFixed(2)}deg)`;
    m.arco.setAttribute('stroke-dasharray', `${exibido[motor].toFixed(2)} 100`);
    m.valor.textContent = Math.round(exibido[motor]);
  }
}

function quadro(agora) {
  const dt = Math.min((agora - ultimoQuadro) / 1000, 0.1);
  ultimoQuadro = agora;
  avancarSimulacao(dt);
  atualizarManometros(dt);
  atualizarLimites();
  requestAnimationFrame(quadro);
}

// ---------- Tela de carregamento ----------
function esconderCarregamento() {
  const tela = $('carregando');
  if (!tela || tela.classList.contains('saindo')) return;
  tela.classList.add('saindo');
  setTimeout(() => tela.remove(), 450);
}

// ---------- Início ----------
document.querySelectorAll('.manometro-svg').forEach((svg) => {
  const motor = svg.closest('.braco').dataset.motor;
  montarManometro(svg);
  manometros[motor] = {
    ponteiro: svg.querySelector('.ponteiro'),
    arco: svg.querySelector('.arco-valor'),
    alvo: svg.querySelector('.alvo-marca'),
    valor: $(`val-${motor}`)
  };
});

ligarBotoesMotor();
ligarSliders();
ligarAtalhos();
ligarPosicoes();
ligarAbas();
$('btn-wifi').addEventListener('click', alternarWifi);
$('theme-toggle').addEventListener('click', alternarTema);
$('btn-som').addEventListener('click', () => { hydroSons.alternar(); atualizarBotaoSom(); });
$('btn-centralizar').addEventListener('click', centralizarEstimativa);
$('btn-parar-tudo').addEventListener('click', pararTudo);
$('btn-limpar').addEventListener('click', () => $('log-box').replaceChildren());
$('btn-gravar').addEventListener('click', alternarGravacao);
$('btn-reproduzir').addEventListener('click', reproduzir);
$('btn-parar-seq').addEventListener('click', pararSequencia);
$('esp-ip').addEventListener('change', () => { $('aviso-ip').textContent = hydroESP32.ipAtual(); });

atualizarBotaoTema();
atualizarBotaoSom();
atualizarEstados();
atualizarSequenciaInfo();
linhaSistema(`Pronto. ESP32 em ${hydroESP32.ipAtual()}.`);
requestAnimationFrame(quadro);

// Carregamento: some quando o 3D fica pronto (ou em no máximo 3 s).
window.addEventListener('hydro:cena-pronta', () => setTimeout(esconderCarregamento, reduzMovimento.matches ? 0 : 350));
setTimeout(esconderCarregamento, 3000);

setTimeout(() => {
  if (!window.cena3dPronta) $('cena3d-erro').hidden = false;
}, 8000);
