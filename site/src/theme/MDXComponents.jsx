import React, {useEffect, useRef, useState} from 'react';
import MDXComponents from '@theme-original/MDXComponents';

// Keep the cells readable on narrow displays. Only tables that need horizontal
// scrolling add a tab stop, so a keyboard user can move across them with arrows.
function Table(props) {
  const ref = useRef(null);
  const [scrolls, setScrolls] = useState(false);
  useEffect(() => {
    const table = ref.current;
    const measure = () => setScrolls(table.scrollWidth > table.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(table);
    return () => observer.disconnect();
  }, []);
  return <table ref={ref} tabIndex={scrolls ? 0 : undefined} {...props} />;
}

export default {...MDXComponents, table: Table};
