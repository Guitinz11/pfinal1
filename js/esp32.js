// Comunicação com o ESP32.
// A requisição é a mesma de sempre: GET http://<IP>/<rota> com mode 'no-cors'.
// Este arquivo só mede o tempo de resposta e avisa a interface do resultado.
// Com 'no-cors' o navegador não mostra o código HTTP: só dá para saber se o ESP32
// respondeu (ok) ou se houve erro de rede (falha).
(() => {
  'use strict';

  const IP_PADRAO = '192.168.4.1';
  const LIMITE_SEM_RESPOSTA = 3000; // ms até mostrar "sem resposta" (a requisição continua)
  let proximoId = 1;

  function ipAtual() {
    const campo = document.getElementById('esp-ip');
    return (campo && campo.value.trim()) || IP_PADRAO;
  }

  function avisar(detalhe) {
    window.dispatchEvent(new CustomEvent('hydro:requisicao', { detail: detalhe }));
  }

  // rota: 'aux_subir' | 'aux_descer' | 'braco_subir' | 'braco_descer' | 'parar'
  function enviar(rota) {
    const id = proximoId++;
    const ip = ipAtual();

    if (!window.hydroSim.wifi) {
      avisar({ id, rota, ip, fase: 'simulacao' });
      return;
    }

    avisar({ id, rota, ip, fase: 'enviado' });
    const inicio = performance.now();
    let terminou = false;
    const alarme = setTimeout(() => {
      if (!terminou) avisar({ id, rota, ip, fase: 'lento', ms: LIMITE_SEM_RESPOSTA });
    }, LIMITE_SEM_RESPOSTA);

    const fim = (fase) => {
      terminou = true;
      clearTimeout(alarme);
      avisar({ id, rota, ip, fase, ms: Math.round(performance.now() - inicio) });
    };

    fetch(`http://${ip}/${rota}`, { mode: 'no-cors' })
      .then(() => fim('ok'))
      .catch(() => fim('falha'));
  }

  window.hydroESP32 = { enviar, ipAtual, IP_PADRAO };
})();
