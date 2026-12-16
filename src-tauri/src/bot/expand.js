// F-079: grok.com's sidebar shows only the first few bots until "Show more" is pressed, and
// the rest are not in the page at all. Press it for the Bots section so the inventory can read
// them. Only while the stock sidebar is hidden by us (data-gd-hide-sidebar), so nothing the user
// can see changes. Spliced after signals.js (sectionOf, inContent). Returns how many were pressed.
var root=document.documentElement;
if(!root||root.getAttribute("data-gd-hide-sidebar")!=="1")return "visible";
var nodes=document.querySelectorAll('button,[role="button"],[data-sidebar-item-label]');
var done=[],clicked=0;
for(var i=0;i<nodes.length&&i<600&&clicked<3;i++){
  var el=nodes[i];
  var text=(el.getAttribute("data-sidebar-item-label")||el.textContent||"").replace(/\s+/g," ").trim();
  if(!/^show (?:\d{1,3} )?more$/i.test(text))continue;
  if(el.getAttribute("aria-expanded")==="true"||inContent(el))continue;
  var twin=false;
  for(var d=0;d<done.length;d++){if(done[d].contains(el)||el.contains(done[d]))twin=true;}
  if(twin||sectionOf(el)!=="Bots")continue;
  done.push(el);
  el.click();
  clicked++;
}
return String(clicked);
