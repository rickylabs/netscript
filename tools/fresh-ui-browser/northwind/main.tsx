import { render } from 'preact';
import { Northwind } from './orders.tsx';

render(<Northwind />, document.getElementById('preview')!);
