// Shared labels and offsets keep the public/staff UI and server slots aligned.
export const VOTE_WEEKS = [
 {key:'this',label:'금주',offset:0},
 {key:'next',label:'차주',offset:7},
 {key:'third',label:'차차주',offset:14},
 {key:'fourth',label:'차차차주',offset:21},
] as const;
