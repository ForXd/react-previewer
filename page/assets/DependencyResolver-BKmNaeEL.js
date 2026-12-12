var e={"@arco-design/web-react":`https://esm.sh/@arco-design/web-react@2.66.19/dist/css/arco.min.css`,antd:`https://esm.sh/antd@6.7.3/dist/reset.css`},t={react:`19.3.1`,"react-dom":`19.3.1`},n={target:`es2022`,bundle:!1,external:[`react`,`react-dom`]};function r(e={}){let n=e.react??e[`react-dom`]??t.react,r=e[`react-dom`]??n;return{react:n,"react-dom":r,"react-dom/client":r,"react/jsx-runtime":n,"react/jsx-dev-runtime":n,...e}}var i=new Set([`antd`]),a=/^(?:https?:)?\/\//i;function o(e){if(e.startsWith(`@`)){let t=e.split(`/`);return t.length>=2?{packageName:`${t[0]}/${t[1]}`,subPath:t.slice(2).join(`/`)}:{packageName:e,subPath:``}}let t=e.indexOf(`/`);return t===-1?{packageName:e,subPath:``}:{packageName:e.substring(0,t),subPath:e.substring(t+1)}}function s(e){let t=e.trim();return!t||a.test(t)?t:t.replace(/^[\s~^=v]+/,``)}function c(e,t,n={}){let{target:r=`es2022`,bundle:a=!1,external:c=[],alias:l={},keepNames:u=!1}=n,{packageName:d,subPath:f}=o(e),p=`https://esm.sh/${l[d]||d}@${s(t)}`;f&&(p+=`/${f}`);let m=new URLSearchParams;r&&m.append(`target`,r),(a||i.has(d))&&m.append(`bundle`,``),c.length>0&&d!==`react`&&m.append(`external`,c.join(`,`)),u&&m.append(`keep-names`,``);let h=m.toString();return h?`${p}?${h}`:p}function l(e,t,n={}){if(a.test(e))return e;let r=t[e];if(r)return a.test(r)?r:c(e,r,n);let{packageName:i}=o(e),s=t[i];if(s)return a.test(s)?s:c(e,s,n)}function u(e,t={}){let n={},r={};return Object.keys(e).forEach(i=>{let a=l(i,e,t);a&&(n[i]=a,r[i]=a)}),{dependencies:n,importMap:{imports:r}}}function d(e){return JSON.stringify(e).replaceAll(`<`,`\\u003c`)}function f(e){return`<script type="importmap">${d({imports:e})}<\/script>`}function p(e,t,n){return`
    const dynamicDependencyLoader = {
      dependencies: new Map(),
      moduleCache: new Map(),
      styleCache: new Map(),
      loading: new Set(),
      statusQueued: false,
      loadedCount: 0,
      get totalCount() { return this.dependencies.size; },

      ensureResource(name, url) {
        if (!this.dependencies.has(name)) {
          this.dependencies.set(name, { url, status: 'pending' });
        }
      },

      setDependencyStatus(name, status, error) {
        const dep = this.dependencies.get(name);
        if (!dep || dep.status === status) return;
        dep.status = status;
        if (status === 'loading') {
          this.loading.add(name);
        } else if (this.loading.delete(name)) {
          this.loadedCount++;
        }
        if (error) dep.error = error;

        // One snapshot per burst. Hidden iframes can suspend animation frames.
        if (this.statusQueued) return;
        this.statusQueued = true;
        queueMicrotask(() => {
          this.statusQueued = false;
          // The final counts will be sent with rendering / ready.
          if (this.loading.size) this.postStatus(this.loading.values().next().value);
        });
      },

      hasBlockingErrors() {
        for (const dep of this.dependencies.values()) {
          if (dep.status === 'error') return true;
        }
        return false;
      },

      progress() {
        return {
          resourceTotal: this.totalCount,
          resourceLoaded: this.loadedCount,
          resourceProgress: this.totalCount ? Math.round(this.loadedCount / this.totalCount * 100) : 100
        };
      },

      postStatus(activeName) {
        const isStyle = activeName.startsWith('style:') || activeName.startsWith('css:') ||
          activeName.startsWith('inline:') || activeName === 'tailwindcss';
        window.parent.postMessage({
          type: 'resource-status',
          data: {
            ...this.progress(),
            phase: isStyle ? 'loading-css' : 'loading-js',
            currentResource: activeName
          }
        }, '*');
      },

      loadModule(name, url) {
        if (!this.moduleCache.has(url)) this.moduleCache.set(url, import(url));
        return this.moduleCache.get(url);
      }
    };

    const dependencyList = ${d(Object.entries(e).map(([e,t])=>({name:e,url:t})))};
    const styleResourceList = ${d(t)};
    const tailwindResource = ${n?`{ name: 'tailwindcss', url: 'https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5' }`:`null`};

    async function preloadDependency(name, url) {
      dynamicDependencyLoader.ensureResource(name, url);
      dynamicDependencyLoader.setDependencyStatus(name, 'loading');
      try {
        const module = await dynamicDependencyLoader.loadModule(name, url);
        dynamicDependencyLoader.dependencies.get(name).module = module;
        dynamicDependencyLoader.setDependencyStatus(name, 'loaded');
      } catch (error) {
        dynamicDependencyLoader.setDependencyStatus(name, 'error', error.message);
        window.parent.postMessage({
          type: 'dependency-error',
          data: { name, url, error: error.message }
        }, '*');
      }
    }

    function applyCrossOrigin(element, url) {
      try {
        const resourceUrl = new URL(url, window.location.href);
        if (resourceUrl.origin !== window.location.origin) {
          element.crossOrigin = 'anonymous';
        }
      } catch (error) {
        element.crossOrigin = 'anonymous';
      }
    }

    dynamicDependencyLoader.loadStyle = async function(name, url) {
      this.ensureResource(name, url);
      if (this.dependencies.get(name).status === 'pending') this.setDependencyStatus(name, 'loading');
      if (this.styleCache.has(url)) {
        const link = await this.styleCache.get(url);
        this.setDependencyStatus(name, 'loaded');
        return link;
      }
      const promise = new Promise((resolve) => {
        const link = document.createElement('link');
        const timeout = window.setTimeout(() => {
          window.parent.postMessage({
            type: 'resource-error',
            data: { name, url, error: 'CSS load timeout' }
          }, '*');
          resolve(link);
        }, 8000);

        link.rel = 'stylesheet';
        applyCrossOrigin(link, url);
        link.href = url;
        link.setAttribute('data-react-preview-style', url);
        link.onload = () => {
          window.clearTimeout(timeout);
          resolve(link);
        };
        link.onerror = () => {
          window.clearTimeout(timeout);
          window.parent.postMessage({
            type: 'resource-error',
            data: { name, url, error: 'CSS load failed' }
          }, '*');
          resolve(link);
        };
        document.head.appendChild(link);
      });
      this.styleCache.set(url, promise);
      promise.then(() => this.setDependencyStatus(name, 'loaded'));
      return promise;
    };

    dynamicDependencyLoader.injectStyle = async function(name, cssText) {
      const key = \`inline:\${name}\`;
      this.ensureResource(key, key);
      if (this.styleCache.has(key)) return this.styleCache.get(key);
      this.setDependencyStatus(key, 'loading');
      const style = document.createElement('style');
      style.setAttribute('data-react-preview-style', key);
      style.textContent = cssText;
      document.head.appendChild(style);
      this.styleCache.set(key, style);
      this.setDependencyStatus(key, 'loaded');
      return style;
    };

    window.__reactPreviewResourceLoader = dynamicDependencyLoader;
    window.__reactPreviewLoadStyle = (url, name = url) => dynamicDependencyLoader.loadStyle(name, url);
    window.__reactPreviewInjectStyle = (name, cssText) => dynamicDependencyLoader.injectStyle(name, cssText);

    async function preloadStyle(name, url) {
      try {
        await dynamicDependencyLoader.loadStyle(name, url);
      } catch (error) {
        dynamicDependencyLoader.setDependencyStatus(name, 'error', error.message);
      }
    }

    async function preloadTailwind() {
      if (!tailwindResource) return;
      try {
        dynamicDependencyLoader.ensureResource(tailwindResource.name, tailwindResource.url);
        dynamicDependencyLoader.setDependencyStatus(tailwindResource.name, 'loading');
        await new Promise((resolve) => {
          if (window.tailwind) {
            resolve(window.tailwind);
            return;
          }
          const script = document.createElement('script');
          const timeout = window.setTimeout(resolve, 8000);
          applyCrossOrigin(script, tailwindResource.url);
          script.src = tailwindResource.url;
          script.onload = () => {
            window.clearTimeout(timeout);
            resolve(script);
          };
          script.onerror = () => {
            window.clearTimeout(timeout);
            window.parent.postMessage({
              type: 'resource-error',
              data: { name: tailwindResource.name, url: tailwindResource.url, error: 'Tailwind CDN load failed' }
            }, '*');
            resolve(script);
          };
          document.head.appendChild(script);
        });
        dynamicDependencyLoader.setDependencyStatus(tailwindResource.name, 'loaded');
      } catch (error) {
        dynamicDependencyLoader.setDependencyStatus(tailwindResource.name, 'error', error.message);
      }
    }
    
    const dependenciesReady = Promise.all([
      ...dependencyList.map(dep => preloadDependency(dep.name, dep.url)),
      ...styleResourceList.map(resource => preloadStyle(\`style:\${resource.name}\`, resource.url)),
      ...(tailwindResource ? [preloadTailwind()] : [])
    ]);
  `}export{d as a,n as c,l as i,r as l,p as n,u as o,o as r,e as s,f as t};