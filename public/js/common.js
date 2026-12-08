function moveGlideIndicator(navEl, activeSelector = '.nav-pill.active') {
  if (!navEl) return;
  requestAnimationFrame(() => {
    const active = navEl.querySelector(activeSelector);
    let ind = navEl.querySelector('.nav-glide-indicator');
    if (!active || active.offsetWidth === 0) {
      if (ind) ind.style.opacity = '0';
      return;
    }
    const navRect = navEl.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const padTop = parseFloat(getComputedStyle(navEl).paddingTop) || 4;
    const padBottom = parseFloat(getComputedStyle(navEl).paddingBottom) || 4;
    const padLeft = parseFloat(getComputedStyle(navEl).paddingLeft) || 4;
    const padRight = parseFloat(getComputedStyle(navEl).paddingRight) || 4;

    const availableWidth = navRect.width - padLeft - padRight;
    const availableHeight = navRect.height - padTop - padBottom;
    const targetWidth = Math.min(activeRect.width, availableWidth);
    const targetHeight = Math.min(activeRect.height, availableHeight);
    const rawLeft = activeRect.left - navRect.left;
    const maxLeft = navRect.width - padRight - targetWidth;
    const targetLeft = Math.max(padLeft, Math.min(rawLeft, maxLeft));
    const targetTop = padTop;

    if (!ind) {
      ind = document.createElement('span');
      ind.className = 'nav-glide-indicator';
      ind.setAttribute('aria-hidden', 'true');
      navEl.prepend(ind);
      navEl.classList.add('has-glide');
      ind.style.transition = 'none';
      ind.style.width = `${targetWidth}px`;
      ind.style.height = `${targetHeight}px`;
      ind.style.transform = `translate3d(${targetLeft}px, ${targetTop}px, 0)`;
      void ind.offsetWidth;
      ind.style.transition = '';
    } else {
      ind.style.opacity = '1';
      ind.style.width = `${targetWidth}px`;
      ind.style.height = `${targetHeight}px`;
      ind.style.transform = `translate3d(${targetLeft}px, ${targetTop}px, 0)`;
    }
  });
}