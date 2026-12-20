const response = await fetch('http://127.0.0.1:8025/rates');
console.log(await response.text());
