// F-074: run by the URL watcher that already samples readyState, so there is no
// new timer. An observer on the sidebar only raises a flag; the rows are read
// again only when it is up. Returns readyState, plus "|watch" (nothing changed)
// or "|bots" (read the inventory again). No suffix: there are no bot rows.
try{
  var ready="missing";
  var state=document.readyState||"";
  if(state==="loading"||state==="interactive"||state==="complete")ready=state;
  var root=document.documentElement;
  if(!root)return ready;
  var slot=root.gdBotWatchV1;
  var live=!!slot&&slot.node.isConnected;
  if(live&&!slot.dirty)return ready+"|watch";
  var rows=botRows();
  var sig=rows.map(function(r){return r.key+"="+botStatus(r.row);}).join("\n");
  if(live){
    slot.dirty=false;
    if(sig===slot.sig)return ready+"|watch";
    slot.sig=sig;
    return ready+"|bots";
  }
  if(slot){slot.observer.disconnect();delete root.gdBotWatchV1;}
  if(!rows.length)return ready;
  var first=rows[0].row;
  var node=first.closest("[data-gd-grok-sidebar]")||first.closest('[data-sidebar="sidebar"]')||first.closest("nav,aside")||first.parentElement;
  var next={node:node,sig:sig,dirty:false,observer:null};
  next.observer=new MutationObserver(function(){next.dirty=true;});
  next.observer.observe(node,{subtree:true,childList:true,attributes:true,attributeFilter:[BOT_SIGNALS.stateAttr,"aria-label"]});
  root.gdBotWatchV1=next;
  return ready+"|bots";
}catch(e){return "missing";}
