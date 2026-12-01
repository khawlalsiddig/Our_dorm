// script.js — what happens when you click things in the room.
// The room is redrawn whenever furniture moves, so these listeners sit on
// the whole page and check what was clicked, instead of on each object.

const panelContent = {
  fridge: {
    title: 'Fridge',
    body: 'Nothing shared yet. Soon this is where you will see what is in the fridge and whose it is.',
  },
  airfryer: {
    title: 'Air fryer',
    body: 'Our dorm has one air fryer that travels between apartments. Right now it is here.',
  },
};

const panel = document.querySelector('#panel');
const panelTitle = document.querySelector('#panel-title');
const panelBody = document.querySelector('#panel-body');
const closeButton = document.querySelector('#panel-close');
let lastOpened = null;

function openPanel(name) {
  const content = panelContent[name];
  if (!content) return;
  panelTitle.textContent = content.title;
  panelBody.textContent = content.body;
  panel.hidden = false;
  lastOpened = name;
  closeButton.focus();
}

function closePanel() {
  panel.hidden = true;
  // Put the keyboard focus back on the thing that opened the panel.
  document.querySelector(`[data-panel="${lastOpened}"]`)?.focus();
}

document.addEventListener('click', (event) => {
  const item = event.target.closest('[data-panel]');
  if (item) openPanel(item.dataset.panel);
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !panel.hidden) {
    closePanel();
    return;
  }
  const item = event.target.closest?.('[data-panel]');
  if (item && (event.key === 'Enter' || event.key === ' ')) {
    event.preventDefault();
    openPanel(item.dataset.panel);
  }
});

closeButton.addEventListener('click', closePanel);
