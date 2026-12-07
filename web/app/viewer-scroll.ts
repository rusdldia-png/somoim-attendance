export type ViewerScroll={x:number;y:number;offsets:{node:Element;top:number;left:number}[]};
export function captureViewerScroll(root:Element|null=document.querySelector('main')):ViewerScroll{
 const nodes=root?[root,...root.querySelectorAll('*')]:[];
 return{x:window.scrollX,y:window.scrollY,offsets:nodes.filter(node=>node.scrollTop||node.scrollLeft).map(node=>({node,top:node.scrollTop,left:node.scrollLeft}))};
}
export function restoreViewerScroll(state:ViewerScroll){
 for(const {node,top,left}of state.offsets)if(node.isConnected){node.scrollTop=top;node.scrollLeft=left}
 window.scrollTo({left:state.x,top:state.y,behavior:'instant'});
}
