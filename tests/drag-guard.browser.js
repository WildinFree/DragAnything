// Browser regression checks against the real unpacked extension.
// Open docs/demo/index.html through docs/scripts/serve.mjs, then evaluate this
// file in that tab (agent-browser eval --stdin). No extension internals mocked.
(async () => {
  const results = [];
  window.dragGuardTestResults = results;
  const image = document.querySelector('#sample');
  if (!image) throw new Error('Open the local demo/index.html playground first.');
  await image.decode();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const assert = (condition, message) => { if (!condition) throw new Error(message); };
  const root = () => document.querySelector('#draganything-ui-host')?.shadowRoot;
  const point = target => {
    const r = target.getBoundingClientRect();
    return {clientX:r.x+r.width/2,clientY:r.y+r.height/2};
  };
  const pointer = (target, type, extra = {}) => target.dispatchEvent(new PointerEvent(type, {
    bubbles:true,composed:true,cancelable:true,isPrimary:true,pointerId:17,
    pointerType:'mouse',button:0,buttons:type === 'pointerdown' ? 1 : 0,
    ...point(target),...extra
  }));
  const arm = async target => { await sleep(60); pointer(target, 'pointermove'); };
  const drag = target => {
    const dataTransfer = new DataTransfer();
    dataTransfer.setData('text/plain', 'native fallback must be cleared');
    const event = new DragEvent('dragstart', {
      bubbles:true,composed:true,cancelable:true,dataTransfer,...point(target)
    });
    target.dispatchEvent(event);
    return {cancelled:event.defaultPrevented,payload:dataTransfer.getData('DownloadURL'),types:[...dataTransfer.types]};
  };
  const end = target => target.dispatchEvent(new DragEvent('dragend', {bubbles:true,composed:true}));
  const blocked = (result, name) => {
    assert(result.cancelled && !result.payload && result.types.length === 0, name);
    results.push(name);
  };
  const accepted = (result, name) => {
    assert(!result.cancelled && result.payload.startsWith('image/'), name+': '+JSON.stringify(result));
    results.push(name);
  };
  const until = async condition => {
    const deadline = performance.now()+5000;
    while (!condition()) {
      if (performance.now()>deadline) throw new Error('Timed out preparing real extension media/UI.');
      await sleep(25);
    }
  };

  assert(document.visibilityState === 'visible', 'Activate the test tab before running these checks.');
  await arm(image);
  await until(() => !!root());
  root().querySelector('.da-split-wrap').dispatchEvent(new PointerEvent('pointerenter'));
  await until(() => root()?.querySelector('.da-label')?.textContent === 'PNG');
  pointer(image,'pointerdown');
  blocked(drag(image),'quick image drag blocked, including native fallback');
  end(image);

  await arm(image); pointer(image,'pointerdown'); await sleep(300);
  accepted(drag(image),'held image drag provides a file payload');
  blocked(drag(image),'a completed hold cannot authorize another drag');
  end(image);

  await arm(image);
  let grip=root().querySelector('.da-seg-drag');
  pointer(grip,'pointerdown');
  blocked(drag(grip),'quick shadow-DOM grip drag blocked');
  end(grip);
  await arm(image); grip=root().querySelector('.da-seg-drag');
  pointer(grip,'pointerdown'); await sleep(300);
  accepted(drag(grip),'held shadow-DOM grip drag provides a file payload');
  end(grip);

  for (const event of ['pointerup','pointercancel']) {
    await arm(image); pointer(image,'pointerdown'); await sleep(300); pointer(image,event);
    blocked(drag(image),event+' clears a previous hold'); end(image);
  }
  await arm(image); pointer(image,'pointerdown'); await sleep(300);
  window.dispatchEvent(new Event('blur'));
  blocked(drag(image),'window blur clears a previous hold'); end(image);

  const input=document.createElement('input'); document.body.append(input);
  await arm(image); pointer(image,'pointerdown'); await sleep(300);
  input.dispatchEvent(new Event('blur',{composed:true}));
  accepted(drag(image),'a page field losing focus does not cancel a held drag');
  end(image); input.remove();

  await arm(image); pointer(image,'pointerdown'); await sleep(300); pointer(image,'pointerdown');
  blocked(drag(image),'new pointer press starts a fresh hold'); end(image);
  await arm(image); pointer(image,'pointerdown',{button:2,buttons:2}); await sleep(300);
  blocked(drag(image),'right button cannot authorize a file drag'); end(image);

  const second=image.cloneNode();
  second.id='second-drag-test';
  second.style.cssText='position:fixed;left:800px;top:30px;width:300px;height:220px;object-fit:cover;border-radius:0;z-index:999';
  document.body.append(second); await second.decode();
  await arm(image); pointer(image,'pointerdown'); await sleep(300);
  blocked(drag(second),'holding one image cannot authorize another image');
  end(second); second.remove();

  const video=document.createElement('video');
  video.src='flower.mp4?drag-guard-test'; video.preload='none';
  video.style.cssText='position:fixed;left:800px;top:30px;width:300px;height:180px;z-index:999';
  document.body.append(video);
  await arm(video); pointer(video,'pointerdown');
  blocked(drag(video),'quick video drag blocked');
  const progress=root().querySelector('.da-progress');
  assert(!progress.classList.contains('show') || !progress.classList.contains('is-active'),'Quick video drag started buffering.');
  results.push('quick video drag does not start a buffering card'); end(video);
  await arm(video); pointer(video,'pointerdown'); await sleep(300);
  const videoDrag=drag(video);
  assert(videoDrag.cancelled && !videoDrag.payload && progress.classList.contains('show') && progress.classList.contains('is-active'),'Held video did not start on-demand buffering.');
  results.push('held video drag starts on-demand buffering');
  root().querySelector('.da-prog-close').click();
  assert(root().querySelector('.da-prog-sub').textContent==='Buffering cancelled','Cancel stopped working.');
  results.push('video buffering Cancel still works'); end(video); video.remove();

  await arm(image);
  root().querySelector('.da-seg-save').click();
  await until(() => root().querySelector('.da-prog-sub').textContent.includes('Saved to Downloads'));
  results.push('explicit save button works without a hold');
  return {passed:results.length,results};
})();
