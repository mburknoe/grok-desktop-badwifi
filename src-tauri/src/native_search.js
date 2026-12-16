// F-079: open grok.com's own search. Fixed script, no arguments, no page text read back. Spliced
// after bot/signals.js. Returns "click" (its sidebar Search entry was pressed), "key" (its own
// Ctrl+K shortcut was sent to the page) or "missing" (not the top frame).
// The sidebar entry is preferred because it is what a person would press; the key event is the
// fallback for a layout where no such entry exists. Nothing here listens for anything.
if(window.top!==window)return "missing";
var scopes=document.querySelectorAll("[data-sidebar],[data-gd-grok-sidebar],nav,aside");
for(var s=0;s<scopes.length&&s<12;s++){
  var nodes=scopes[s].querySelectorAll('[data-sidebar-item-label],button,a[href],[role="button"]');
  for(var i=0;i<nodes.length&&i<300;i++){
    var el=nodes[i];
    var text=(el.getAttribute("data-sidebar-item-label")||el.getAttribute("aria-label")||el.textContent||"").replace(/\s+/g," ").trim();
    if(!/^search$/i.test(text)||typeof el.click!=="function")continue;
    el.click();
    return "click";
  }
}
var mac=/Mac|iPhone|iPad/.test(navigator.platform||"");
var init={key:"k",code:"KeyK",keyCode:75,which:75,bubbles:true,cancelable:true,ctrlKey:!mac,metaKey:mac};
var target=document.activeElement||document.body;
target.dispatchEvent(new KeyboardEvent("keydown",init));
target.dispatchEvent(new KeyboardEvent("keyup",init));
return "key";
