// "ID do cliente" do Google (OAuth), criado no Google Cloud. É o mesmo do G/inga (um cliente para os apps da família).
// É público por natureza: só identifica o app; quem decide o acesso é a própria pessoa, ao entrar com a conta Google dela.
// No Google Cloud, o endereço https://apps-fgf.github.io/giro/ precisa estar nas URIs de redirecionamento autorizadas.
// Vazio = só a opção "sem conta" (dados só neste navegador).
window.GIRO_CONFIG = {
  googleClientId: '963615366217-ku6ostr0b9kv8eah4cgqk3htm5urnrne.apps.googleusercontent.com',
};
