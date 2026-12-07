const activationView = document.getElementById('activationView');
const catalogView = document.getElementById('catalogView');
const activationInput = document.getElementById('activationCode');
const message = document.getElementById('activationMessage');

function showActivation() {
  catalogView.classList.add('hidden');
  activationView.classList.remove('hidden');
  document.getElementById('pageName').textContent = 'Activación';
}

function showCatalog(section = 'Inicio') {
  activationView.classList.add('hidden');
  catalogView.classList.remove('hidden');
  document.getElementById('pageName').textContent = section;
  document.getElementById('catalogTitle').textContent = section === 'Inicio' ? 'Tu biblioteca' : section;
  document.getElementById('catalogHint').textContent = 'Esperando una lista asignada desde el panel.';
}

document.querySelectorAll('.nav-item[data-view]').forEach(button => {
  button.addEventListener('click', () => {
    document.querySelectorAll('.nav-item[data-view]').forEach(item => item.classList.remove('active'));
    button.classList.add('active');
    const view = button.dataset.view;
    if (view === 'home') showCatalog('Inicio');
    else showCatalog(view === 'live' ? 'TV en vivo' : view === 'movies' ? 'Películas' : 'Series');
  });
});

function requestActivation() {
  const code = activationInput.value.trim();
  if (!code) {
    message.textContent = 'Escribe el código de activación para continuar.';
    activationInput.focus();
    return;
  }
  // Deliberately no local activation bypass: real authorization must be verified by the server.
  message.textContent = 'La interfaz está preparada. Para activar de verdad, primero debemos desplegar y configurar la API segura de licencias.';
}

document.getElementById('activateButton').addEventListener('click', requestActivation);
activationInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') requestActivation();
});
document.getElementById('activateTop').addEventListener('click', showActivation);
document.getElementById('openActivation').addEventListener('click', showActivation);
document.getElementById('settingsButton').addEventListener('click', () => {
  message.textContent = 'La configuración de servidor y dispositivo se añadirá en la siguiente etapa.';
  showActivation();
});

showActivation();