declare module "fengari-web";
declare module "*?raw" {
    const value: string;
    export default value;
}
declare module "*?worker" {
    const ctor: new () => Worker;
    export default ctor;
}
